import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ArrowDown, ArrowLeft, ArrowUp, Image, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { VisibilityBadge } from '@/components/publication-controls'
import { AssetPreview } from '@/media/asset-preview'
import type { AdminClient } from '@/lib/supabase'
import { fetchProjects, initialFilters, pageSize, projectQuery } from './project-queries'
import type { Project } from './project-queries'

async function readFeatured(client: AdminClient, signal: AbortSignal) {
  const rows: Project[] = []
  const batch = 200
  for (let offset = 0; ; offset += batch) {
    const result = await projectQuery(client).eq('is_featured', true).order('featured_order', { nullsFirst: false })
      .order('display_order').order('slug', { nullsFirst: false }).order('id')
      .range(offset, offset + batch - 1).abortSignal(signal)
    if (offset && result.status === 416) return rows
    if (result.error || result.count === null) throw new Error('Featured work unavailable')
    rows.push(...result.data)
    if (rows.length >= result.count || result.data.length < batch) return rows
  }
}

function title(project: Project) {
  return project.title_en?.trim() || project.title_fr?.trim() || 'Untitled project'
}

function ProjectLabels({ project }: { project: Project }) {
  return <div className="project-badges"><Badge variant="outline" className="project-status">{project.status}</Badge>
    <VisibilityBadge status={project.status} seriesId={project.event_series_id} seriesStatus={project.event_series?.status} /></div>
}

export default function FeaturedWork({ client }: { client: AdminClient }) {
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ attempt: number; rows: Project[] } | 'error' | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [notice, setNotice] = useState('')
  const pending = useRef(false)
  const current = loaded && loaded !== 'error' && loaded.attempt === attempt ? loaded.rows : null

  useEffect(() => {
    const controller = new AbortController()
    void readFeatured(client, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(
      rows => { if (!controller.signal.aborted) setLoaded({ attempt, rows }) },
      () => { if (!controller.signal.aborted) setLoaded('error') },
    )
    return () => controller.abort()
  }, [client, attempt])

  async function save(desired: Project[], added = false) {
    if (!current || pending.current) return
    pending.current = true
    setBusy(true)
    setMessage('')
    setNotice('')
    try {
      const { error } = await client.rpc('save_featured_projects', {
        expected_order: current.map(project => project.id), desired_order: desired.map(project => project.id),
      }).abortSignal(AbortSignal.timeout(10000))
      if (error?.code === '40001') {
        setOpen(false)
        setAttempt(value => value + 1)
        setMessage('Featured work changed in another session. Review the refreshed selection and try again.')
      } else if (error) setMessage('Could not save featured work. Try again.')
      else {
        setLoaded({ attempt, rows: desired })
        if (added) setOpen(false)
        setNotice(added ? 'Project added to Featured work.' : 'Featured work saved.')
      }
    } catch {
      setMessage('Could not save featured work. Try again.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function move(index: number, target: number) {
    if (!current || target < 0 || target >= current.length) return
    const desired = [...current]
    const [project] = desired.splice(index, 1)
    desired.splice(target, 0, project)
    void save(desired)
  }

  return <>
    <Link to="/projects" className="editor-back project-title-link"><ArrowLeft size={16} /> Projects</Link>
    <div className="page-intro project-editor-heading"><div><h1>Featured work</h1>
      <p className="muted">Set the homepage order. Visitors see only publicly visible projects from this selection.</p></div>
      <Button disabled={busy || !current} onClick={() => { setMessage(''); setOpen(true) }}><Plus /> Add project</Button>
    </div>
    {!open && message && <p role="alert" className="editor-feedback form-error">{message}</p>}
    {notice && <p role="status" className="editor-feedback">{notice}</p>}
    {busy && <p role="status">Saving featured work…</p>}
    {loaded === 'error' ? <div role="alert"><p>Could not load featured work.</p>
      <Button variant="outline" onClick={() => { setLoaded(null); setAttempt(value => value + 1) }}>Try again</Button></div>
      : !current ? <p role="status">Loading featured work…</p> : current.length ?
        <ol className="featured-list" aria-label="Featured projects">{current.map((project, index) => {
          const cover = project.cover[0]?.media_assets
          return <li key={project.id}><Card><CardContent className="featured-row">
            <div className="featured-image" aria-hidden="true">{cover ? <AssetPreview client={client} asset={cover} thumbnailOnly /> :
              <div className="project-cover"><Image size={20} /></div>}</div>
            <div><Link to={`/projects/${project.id}`} className="project-title-link">{title(project)}</Link><ProjectLabels project={project} /></div>
            <div className="editor-actions">
              <Button variant="outline" size="icon" disabled={busy || index === 0} aria-label={`Move ${title(project)} earlier`} onClick={() => move(index, index - 1)}><ArrowUp /></Button>
              <Button variant="outline" size="icon" disabled={busy || index === current.length - 1} aria-label={`Move ${title(project)} later`} onClick={() => move(index, index + 1)}><ArrowDown /></Button>
              <Button variant="ghost" disabled={busy} aria-label={`Remove ${title(project)} from Featured work`}
                onClick={() => void save(current.filter(item => item.id !== project.id))}>Remove</Button>
            </div>
          </CardContent></Card></li>
        })}</ol> : <Card><CardContent><p className="muted">No projects are featured yet.</p></CardContent></Card>}
    {open && current && <FeaturedPicker client={client} busy={busy} message={message} onClose={() => setOpen(false)}
      onAdd={project => void save([...current, project], true)} />}
  </>
}

function FeaturedPicker({ client, busy, message, onClose, onAdd }: {
  client: AdminClient; busy: boolean; message: string; onClose: () => void; onAdd: (project: Project) => void
}) {
  const [text, setText] = useState('')
  const [filters, setFilters] = useState({ ...initialFilters, featured: 'no' })
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ filters: typeof filters; result: Awaited<ReturnType<typeof fetchProjects>> } | 'error' | null>(null)
  const result = loaded && loaded !== 'error' && loaded.filters === filters && text.trim() === filters.search ? loaded.result : null
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const search = text.trim()
      setFilters(current => search === current.search ? current : { ...current, search, page: 0 })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [text])
  useEffect(() => {
    const controller = new AbortController()
    void fetchProjects(client, filters, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(
      data => {
        if (controller.signal.aborted) return
        if (filters.page && !data.rows.length) setFilters(current => ({ ...current, page: 0 }))
        else setLoaded({ filters, result: data })
      },
      () => { if (!controller.signal.aborted) setLoaded('error') },
    )
    return () => controller.abort()
  }, [client, filters, attempt])
  return <Sheet open onOpenChange={value => { if (!value && !busy) onClose() }}>
    <SheetContent side="right" className="media-details">
      <header><SheetTitle>Add to Featured work</SheetTitle>
        <SheetDescription>Add any project. Its publication status stays the same.</SheetDescription></header>
      <label className="field">Search projects<Input type="search" disabled={busy} value={text} maxLength={120} onChange={event => setText(event.target.value)} /></label>
      {message && <p role="alert" className="form-error">{message}</p>}
      {loaded === 'error' ? <div role="alert"><p>Could not load projects.</p>
        <Button variant="outline" onClick={() => { setLoaded(null); setAttempt(value => value + 1) }}>Try again</Button></div> :
        !result ? <p role="status">Loading projects…</p> : result.rows.length ?
          <ul className="featured-picker">{result.rows.map(project => <li key={project.id}>
            <div><strong>{title(project)}</strong><ProjectLabels project={project} /></div>
            <Button variant="outline" disabled={busy} aria-label={`Add ${title(project)} to Featured work`} onClick={() => onAdd(project)}>Add</Button>
          </li>)}</ul> : <p className="muted">No matching projects to add.</p>}
      {result && result.count > pageSize && <nav className="project-pagination" aria-label="Available project pages">
        <Button variant="outline" disabled={busy || !filters.page} onClick={() => setFilters(current => ({ ...current, page: current.page - 1 }))}>Previous</Button>
        <span>Page {filters.page + 1} of {Math.ceil(result.count / pageSize)}</span>
        <Button variant="outline" disabled={busy || (filters.page + 1) * pageSize >= result.count}
          onClick={() => setFilters(current => ({ ...current, page: current.page + 1 }))}>Next</Button>
      </nav>}
    </SheetContent>
  </Sheet>
}
