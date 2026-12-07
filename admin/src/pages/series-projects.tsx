import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Image, Plus } from 'lucide-react'
import type { QueryData } from '@supabase/supabase-js'
import { VisibilityBadge } from '@/components/publication-controls'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import type { AdminClient } from '@/lib/supabase'
import { AssetPreview } from '@/media/asset-preview'
import { pageSize, projectCover, searchOperand } from './project-queries'

function editionQuery(client: AdminClient) {
  return client.from('projects').select(
    `id,title_en,title_fr,event_date,end_date,status,updated_at,${projectCover}`, { count: 'exact' },
  ).eq('cover.placement', 'cover')
}

type Project = QueryData<ReturnType<typeof editionQuery>>[number]

function projectTitle(project: Project) {
  return project.title_en?.trim() || project.title_fr?.trim() || 'Untitled project'
}

const date = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeZone: 'UTC' })

function projectDate(project: Project) {
  if (!project.event_date) return 'No date'
  const start = new Date(project.event_date)
  return project.end_date && project.end_date !== project.event_date
    ? date.formatRange(start, new Date(project.end_date)) : date.format(start)
}

function Pagination({ page, count, label, onChange }: {
  page: number; count: number; label: string; onChange: (page: number) => void
}) {
  if (count <= pageSize) return null
  return <nav className="project-pagination" aria-label={label}>
    <Button variant="outline" disabled={!page} onClick={() => onChange(page - 1)}>Previous</Button>
    <span>Page {page + 1} of {Math.ceil(count / pageSize)}</span>
    <Button variant="outline" disabled={(page + 1) * pageSize >= count} onClick={() => onChange(page + 1)}>Next</Button>
  </nav>
}

export function SeriesProjects({ client, id, status, busy, onBusy, onAttached }: {
  client: AdminClient; id: string; status: string; busy: boolean; onBusy: (busy: boolean) => void; onAttached: () => void
}) {
  const [page, setPage] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ page: number; attempt: number; count: number; rows: Project[] } | 'error' | null>(null)
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const loaded = result && result !== 'error' && result.page === page && result.attempt === attempt ? result : null
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    const start = page * pageSize
    void editionQuery(client).eq('event_series_id', id).order('event_date', { ascending: false, nullsFirst: false })
      .order('id').range(start, start + pageSize - 1).abortSignal(signal).then(response => {
        if (controller.signal.aborted) return
        if (page > 0 && (response.status === 416 || (response.data && !response.data.length))) setPage(0)
        else if (response.error || response.count === null) setResult('error')
        else setResult({ page, attempt, count: response.count, rows: response.data })
      })
    return () => controller.abort()
  }, [client, id, page, attempt, status])

  return <section className="project-results taxonomy-editions" aria-label="Associated projects">
    <div className="editor-section-heading">
      <h2>Associated projects</h2>
      <div className="editor-actions">
        <Button variant="outline" disabled={busy} onClick={() => { setNotice(''); setOpen(true) }}>Associate existing project</Button>
        <Button asChild><Link to={`/projects/new?series=${id}`}><Plus /> New project</Link></Button>
      </div>
    </div>
    {status !== 'published' && <p className="editor-feedback">This event series is {status}. Its projects stay hidden from the public even if their project status is published.</p>}
    {notice && <p role="status" className="editor-feedback">{notice}</p>}
    {result === 'error' ? <div role="alert"><p>Could not load associated projects.</p>
      <Button variant="outline" onClick={() => { setResult(null); setAttempt(value => value + 1) }}>Try again</Button></div> : !loaded ?
      <p role="status" className="muted">Loading associated projects…</p> : !loaded.rows.length ? <p className="muted">No projects are associated yet.</p> :
      <ul className="project-grid taxonomy-grid" aria-label="Edition projects">{loaded.rows.map(project => {
        const cover = project.cover[0]?.media_assets
        return <li key={project.id}><Card className="project-tile">
          {cover ? <AssetPreview key={cover.id} client={client} asset={cover} thumbnailOnly /> :
            <div className="project-cover" aria-hidden="true"><Image size={24} /></div>}
          <CardContent className="project-tile-content">
            <h3><Link className="project-title-link" to={'/projects/' + project.id}>{projectTitle(project)}</Link></h3>
            <p className="muted">{projectDate(project)}</p>
            <div className="project-badges"><Badge variant="outline" className="project-status">{project.status}</Badge>
              <VisibilityBadge status={project.status} seriesId={id} seriesStatus={status} /></div>
          </CardContent>
        </Card></li>
      })}</ul>}
    {loaded && <Pagination page={page} count={loaded.count} label="Edition project pages" onChange={setPage} />}
    {open && <ExistingProjectPicker client={client} seriesId={id} seriesStatus={status} onBusy={onBusy} onClose={() => setOpen(false)} onAttached={() => {
      setOpen(false)
      setPage(0)
      setAttempt(value => value + 1)
      setNotice('Project associated.')
      onAttached()
    }} />}
  </section>
}

function ExistingProjectPicker({ client, seriesId, seriesStatus, onBusy, onClose, onAttached }: {
  client: AdminClient; seriesId: string; seriesStatus: string; onBusy: (busy: boolean) => void
  onClose: () => void; onAttached: () => void
}) {
  const [text, setText] = useState('')
  const [query, setQuery] = useState({ search: '', page: 0, attempt: 0 })
  const [loaded, setLoaded] = useState<{ query: typeof query; count: number; rows: Project[] } | 'error' | null>(null)
  const [selected, setSelected] = useState<Project | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const result = loaded && loaded !== 'error' && loaded.query === query && text.trim() === query.search ? loaded : null

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const search = text.trim()
      setQuery(current => current.search === search ? current : { ...current, search, page: 0 })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [text])

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    const request = editionQuery(client).is('event_series_id', null)
    if (query.search) {
      const operand = searchOperand(query.search)
      request.or(`title_en.imatch.${operand},title_fr.imatch.${operand}`)
    }
    const start = query.page * pageSize
    void request.order('event_date', { ascending: false, nullsFirst: false }).order('id')
      .range(start, start + pageSize - 1).abortSignal(signal).then(response => {
        if (controller.signal.aborted) return
        if (query.page && (response.status === 416 || (response.data && !response.data.length))) {
          setQuery(current => ({ ...current, page: 0 }))
        } else if (response.error || response.count === null) setLoaded('error')
        else setLoaded({ query, count: response.count, rows: response.data })
      })
    return () => controller.abort()
  }, [client, query])

  async function attach() {
    if (!selected || pending.current) return
    pending.current = true
    setSaving(true)
    onBusy(true)
    setError('')
    try {
      const result = await client.from('projects').update({ event_series_id: seriesId }).eq('id', selected.id)
        .is('event_series_id', null).eq('updated_at', selected.updated_at)
        .select('id').abortSignal(AbortSignal.timeout(10000)).maybeSingle()
      if (result.error) throw result.error
      if (!result.data) {
        setError('This project changed or joined another series. Review the refreshed list and select again.')
        setSelected(null)
        setQuery(current => ({ ...current, attempt: current.attempt + 1 }))
        return
      }
      onAttached()
    } catch {
      setError('Could not associate this project. Try again.')
    } finally {
      pending.current = false
      setSaving(false)
      onBusy(false)
    }
  }

  return <Sheet open onOpenChange={value => { if (!value && !saving) onClose() }}>
    <SheetContent side="right" className="media-details">
      <header><SheetTitle>Associate existing project</SheetTitle>
        <SheetDescription>Choose a standalone project. To move a project from another series, open that project and change its event series there.</SheetDescription>
      </header>
      <label className="field">Search projects<Input type="search" value={text} maxLength={120} disabled={saving} onChange={event => {
        setText(event.target.value)
        setSelected(null)
      }} /></label>
      {loaded === 'error' ? <div role="alert"><p>Could not load available projects.</p>
        <Button variant="outline" onClick={() => { setLoaded(null); setQuery(current => ({ ...current, attempt: current.attempt + 1 })) }}>Try again</Button></div> : !result ?
        <p role="status" className="muted">Loading projects…</p> : !result.rows.length ? <p className="muted">No matching standalone projects.</p> :
        <fieldset className="series-project-options" disabled={saving}><legend className="sr-only">Available projects</legend>
          {result.rows.map(project => <label key={project.id}>
            <input type="radio" name="series-project" checked={selected?.id === project.id} onChange={() => setSelected(project)} />
            <span><strong>{projectTitle(project)}</strong><small className="muted">{projectDate(project)} · {project.status}</small></span>
          </label>)}
        </fieldset>}
      {result && <Pagination page={query.page} count={result.count} label="Available project pages" onChange={page => {
        if (!saving) { setSelected(null); setQuery(current => ({ ...current, page })) }
      }} />}
      {error && <p role="alert" className="form-error">{error}</p>}
      {selected?.status === 'published' && seriesStatus !== 'published' &&
        <p className="editor-feedback">Associating this project will hide it from the public while the series is {seriesStatus}.</p>}
      <div className="editor-actions"><Button disabled={!selected || saving} onClick={() => void attach()}>
        {saving ? 'Associating…' : 'Associate project'}
      </Button></div>
    </SheetContent>
  </Sheet>
}
