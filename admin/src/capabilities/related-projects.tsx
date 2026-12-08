import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Image } from 'lucide-react'
import { VisibilityBadge } from '@/components/publication-controls'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import type { AdminClient } from '@/lib/supabase'
import { AssetPreview } from '@/media/asset-preview'
import { OrderButtons } from '@/organizations/organization-components'
import { fetchProjects, initialFilters, pageSize } from '@/pages/project-queries'
import { projectName, readRelatedProjects } from './queries'
import type { RelatedProject } from './queries'

function ProjectThumbnail({ client, project }: { client: AdminClient; project: RelatedProject }) {
  const cover = project.cover[0]?.media_assets
  return <div className="featured-image" aria-hidden="true">{cover ? <AssetPreview key={cover.id} client={client} asset={cover} /> :
    <div className="project-cover"><Image size={20} /></div>}</div>
}

function ProjectPicker({ client, associated, onClose, onReturnFocus, onSelect }: {
  client: AdminClient; associated: Set<string>; onClose: () => void; onReturnFocus: () => void; onSelect: (projects: RelatedProject[]) => Promise<void>
}) {
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState(initialFilters)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ filters: typeof filters; data: Awaited<ReturnType<typeof fetchProjects>> } | 'error' | null>(null)
  const [selection, setSelection] = useState<RelatedProject[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const result = loaded && loaded !== 'error' && loaded.filters === filters && search.trim() === filters.search ? loaded.data : null
  const selected = selection.filter(item => !associated.has(item.id))

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const value = search.trim()
      setFilters(previous => previous.search === value ? previous : { ...previous, search: value, page: 0 })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    const controller = new AbortController()
    void fetchProjects(client, filters, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(
      data => {
        if (controller.signal.aborted) return
        if (filters.page && !data.rows.length) setFilters(previous => ({ ...previous, page: 0 }))
        else setLoaded({ filters, data })
      },
      () => { if (!controller.signal.aborted) setLoaded('error') },
    )
    return () => controller.abort()
  }, [client, filters, attempt])

  async function attach() {
    if (busy || !selected.length) return
    setBusy(true)
    setError('')
    try { await onSelect(selected); onClose() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not attach related projects. Try again.') }
    finally { setBusy(false) }
  }

  return <Sheet open onOpenChange={value => { if (!value && !busy) onClose() }}>
    <SheetContent side="right" className="media-details" onCloseAutoFocus={event => {
      event.preventDefault()
      onReturnFocus()
    }}>
      <header><SheetTitle>Select related projects</SheetTitle><SheetDescription>Choose existing portfolio projects for this capability.</SheetDescription></header>
      <label className="field">Search projects<Input type="search" value={search} maxLength={120} disabled={busy} onChange={event => setSearch(event.target.value)} /></label>
      {error && <p role="alert" className="form-error">{error}</p>}
      {loaded === 'error' ? <div role="alert"><p>Could not load projects.</p>
        <Button variant="outline" onClick={() => { setLoaded(null); setAttempt(value => value + 1) }}>Try again</Button></div> :
        !result ? <p role="status">Loading projects…</p> : !result.rows.length ? <p className="muted">No matching projects.</p> :
        <ul className="featured-picker" aria-label="Available projects">{result.rows.map(project => {
          const attached = associated.has(project.id)
          const checked = attached || selected.some(item => item.id === project.id)
          return <li key={project.id}><label className="capability-project-choice">
            <input type="checkbox" checked={checked} disabled={attached || busy} onChange={event => {
              const checked = event.target.checked
              setSelection(previous => checked ? [...previous, project] : previous.filter(item => item.id !== project.id))
            }} />
            <span>{projectName(project)} {attached && <small className="muted">Already attached</small>}</span>
          </label></li>
        })}</ul>}
      {result && result.count > pageSize && <nav className="project-pagination" aria-label="Available project pages">
        <Button variant="outline" disabled={busy || !filters.page} onClick={() => setFilters(previous => ({ ...previous, page: previous.page - 1 }))}>Previous</Button>
        <span>Page {filters.page + 1} of {Math.ceil(result.count / pageSize)}</span>
        <Button variant="outline" disabled={busy || (filters.page + 1) * pageSize >= result.count} onClick={() =>
          setFilters(previous => ({ ...previous, page: previous.page + 1 }))}>Next</Button>
      </nav>}
      <Button disabled={busy || !selected.length} onClick={() => void attach()}>Attach selected ({selected.length})</Button>
    </SheetContent>
  </Sheet>
}

export function RelatedProjects({ client, capability, disabled, onActivityChange }: {
  client: AdminClient; capability: string; disabled: boolean; onActivityChange: (active: boolean) => void
}) {
  const [rows, setRows] = useState<RelatedProject[] | 'error' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [picker, setPicker] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const pending = useRef(false)
  const selectButton = useRef<HTMLButtonElement>(null)
  const locked = disabled || busy

  useEffect(() => {
    const controller = new AbortController()
    void readRelatedProjects(client, capability, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(
      data => { if (!controller.signal.aborted) setRows(data) },
      () => { if (!controller.signal.aborted) setRows('error') },
    )
    return () => controller.abort()
  }, [client, capability, attempt])

  async function save(desired: RelatedProject[]) {
    if (!Array.isArray(rows) || disabled || pending.current) throw new Error('Wait for the related projects to finish loading.')
    pending.current = true
    setBusy(true)
    onActivityChange(true)
    setError('')
    setNotice('')
    try {
      const { error } = await client.rpc('save_capability_projects', {
        target_capability: capability, expected_order: rows.map(project => project.id), desired_order: desired.map(project => project.id),
      }).abortSignal(AbortSignal.timeout(10000))
      if (error?.code === '40001') {
        setRows(null)
        setAttempt(value => value + 1)
        throw new Error('Related projects changed in another session. Review the refreshed list and try again.')
      }
      if (error) throw new Error('Could not save the related projects. Try again.')
      setRows(desired)
      setNotice('Related projects saved.')
    } finally { pending.current = false; setBusy(false); onActivityChange(false) }
  }

  function update(desired: RelatedProject[]) {
    void save(desired).catch(cause => setError(cause instanceof Error ? cause.message : 'Could not save the related projects.'))
  }

  return <Card className="publication-panel taxonomy-editor"><CardContent>
    <div className="editor-section-heading"><h2>Related portfolio projects</h2>
      <Button ref={selectButton} variant="outline" disabled={locked || !Array.isArray(rows)} onClick={() => setPicker(true)}>Select projects</Button></div>
    <p className="muted relationship-help">Associations save immediately. Public visitors see only projects that are publicly visible.</p>
    {error && <p role="alert" className="form-error">{error}</p>}
    {notice && <p role="status" className="muted">{notice}</p>}
    {busy && <p role="status">Saving related projects…</p>}
    {rows === 'error' ? <div role="alert"><p>Could not load related projects.</p>
      <Button variant="outline" onClick={() => { setRows(null); setAttempt(value => value + 1) }}>Try again</Button></div> :
      !rows ? <p className="muted">Loading related projects…</p> : !rows.length ? <p className="muted relationship-help">No related projects yet.</p> :
      <ol className="featured-list relationship-help" aria-label="Related projects">{rows.map((project, index) => {
        const name = projectName(project)
        return <li key={project.id}><Card><CardContent className="featured-row">
          <ProjectThumbnail client={client} project={project} />
          <div><Link to={'/projects/' + project.id} className="project-title-link">{name}</Link>
            <div><VisibilityBadge status={project.status} seriesId={project.event_series_id} seriesStatus={project.event_series?.status} /></div></div>
          <div className="editor-actions"><OrderButtons label={name} first={index === 0} last={index === rows.length - 1} disabled={locked} move={direction => {
            const next = [...rows]
            next.splice(index, 1)
            next.splice(index + direction, 0, project)
            update(next)
          }} />
            <Button variant="ghost" disabled={locked} aria-label={`Remove ${name} from capability`}
              onClick={() => update(rows.filter(item => item.id !== project.id))}>Remove</Button></div>
        </CardContent></Card></li>
      })}</ol>}
    {picker && <ProjectPicker client={client} associated={new Set(Array.isArray(rows) ? rows.map(project => project.id) : [])}
      onClose={() => setPicker(false)} onReturnFocus={() => selectButton.current?.focus()} onSelect={async projects => {
        if (!Array.isArray(rows)) throw new Error('Wait for the related projects to reload.')
        const ids = new Set(rows.map(project => project.id))
        await save([...rows, ...projects.filter(project => !ids.has(project.id))])
      }} />}
  </CardContent></Card>
}
