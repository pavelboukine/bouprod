import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { ChevronLeft, ChevronRight, FolderOpen, Image, LayoutGrid, List, Plus, Search } from 'lucide-react'
import { VisibilityBadge } from '@/components/publication-controls'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import type { AdminClient } from '@/lib/supabase'
import { AssetPreview } from '@/media/asset-preview'
import { fetchProjectOptions, fetchProjects, initialFilters, pageSize, statuses } from './project-queries'
import type { Project } from './project-queries'

const date = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeZone: 'UTC' })
const timestamp = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short' })

function seriesLabel(series: NonNullable<Project['event_series']>) {
  return series.title_en?.trim() || series.title_fr?.trim() || series.slug
}

function projectTitle(project: Project) {
  return project.title_en?.trim() || project.title_fr?.trim() || 'Untitled project'
}

function projectDetails(project: Project) {
  return [
    project.categories?.name_en ?? 'No category',
    project.event_series ? seriesLabel(project.event_series) : 'No series',
    project.event_date ? date.format(new Date(project.event_date)) : 'No date',
    project.venue?.trim() || 'No venue',
  ]
}

function ProjectStatus({ project }: { project: Project }) {
  return <div className="project-badges"><Badge variant="outline" className="project-status">{project.status}</Badge>
    <VisibilityBadge status={project.status} seriesId={project.event_series_id} seriesStatus={project.event_series?.status} /></div>
}

function ProjectUpdated({ project }: { project: Project }) {
  return <time dateTime={project.updated_at}>{timestamp.format(new Date(project.updated_at))}</time>
}

function ProjectResults({ client, rows, grid }: { client: AdminClient; rows: Project[]; grid: boolean }) {
  if (grid) return (
    <ul className="project-grid" aria-label="Project cards">
      {rows.map(project => {
        const [category, series, date, venue] = projectDetails(project)
        const cover = project.cover[0]?.media_assets
        return (
          <li key={project.id}>
            <Card className="project-tile">
              <div aria-hidden="true">
                {cover ? <AssetPreview key={cover.id} client={client} asset={cover} thumbnailOnly /> :
                  <div className="project-cover"><Image size={24} /></div>}
              </div>
              <CardContent className="project-tile-content">
                <h2><Link className="project-title-link" to={`/projects/${project.id}`}>{projectTitle(project)}</Link></h2>
                <div className="project-badges"><ProjectStatus project={project} />{project.is_featured && <Badge variant="secondary">Featured</Badge>}</div>
                <dl>
                  <div><dt>Category</dt><dd>{category}</dd></div>
                  <div><dt>Event series</dt><dd>{series}</dd></div>
                  <div><dt>Event date</dt><dd>{date}</dd></div>
                  <div><dt>Venue</dt><dd>{venue}</dd></div>
                  <div><dt>Updated</dt><dd><ProjectUpdated project={project} /></dd></div>
                </dl>
              </CardContent>
            </Card>
          </li>
        )
      })}
    </ul>
  )
  return (
    <div className="project-table-scroll" tabIndex={0} role="region" aria-label="Scrollable project list">
      <table className="project-table">
        <caption className="sr-only">Project results</caption>
        <thead><tr>{['Project', 'Category', 'Event series', 'Event date', 'Venue', 'Status', 'Featured', 'Updated'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>
          {rows.map(project => (
            <tr key={project.id}>
              <th scope="row"><Link className="project-title-link" to={`/projects/${project.id}`}>{projectTitle(project)}</Link></th>
              {projectDetails(project).map((detail, index) => <td key={index}>{detail}</td>)}
              <td><ProjectStatus project={project} /></td>
              <td>{project.is_featured ? 'Yes' : 'No'}</td>
              <td><ProjectUpdated project={project} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function Projects({ client }: { client: AdminClient }) {
  const [filters, setFilters] = useState(initialFilters)
  const [text, setText] = useState('')
  const [grid, setGrid] = useState(() => {
    try { return localStorage.getItem('bouprod-project-view') === 'grid' } catch { return false }
  })
  const [options, setOptions] = useState<Awaited<ReturnType<typeof fetchProjectOptions>> | 'error' | null>(null)
  const [request, setRequest] = useState<{ filters: typeof filters; data: Awaited<ReturnType<typeof fetchProjects>> | 'error' }>()
  const [attempt, setAttempt] = useState(0)
  const result = request?.filters === filters ? request.data : null
  const queryFailed = result === 'error' || options === 'error'

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const search = text.trim()
      setFilters(current => current.search === search ? current : { ...current, search, page: 0 })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [text])

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    void fetchProjectOptions(client, signal).then(
      data => { if (!controller.signal.aborted) setOptions(data) },
      () => { if (!controller.signal.aborted) setOptions('error') },
    )
    return () => controller.abort()
  }, [client, attempt])

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    void fetchProjects(client, filters, signal).then(data => {
      if (controller.signal.aborted) return
      if (filters.page && !data.rows.length) {
        setFilters(current => current === filters ? { ...current, page: 0 } : current)
        return
      }
      setRequest({ filters, data })
    }, () => {
      if (!controller.signal.aborted) setRequest({ filters, data: 'error' })
    })
    return () => controller.abort()
  }, [client, filters, attempt])

  function setFilter(key: 'status' | 'category' | 'series' | 'featured' | 'sort', value: string) {
    setFilters(current => ({ ...current, [key]: value, page: 0 }))
  }

  function setView(value: boolean) {
    setGrid(value)
    try { localStorage.setItem('bouprod-project-view', value ? 'grid' : 'list') } catch { /* Preference is optional. */ }
  }

  function reset() {
    setText('')
    setFilters(initialFilters)
  }

  const metadata = options && options !== 'error' ? options : null
  const data = result && result !== 'error' ? result : null
  const filtered = Boolean(filters.search || filters.status || filters.category || filters.series || filters.featured)
  const loading = !queryFailed && (!data || !metadata || text.trim() !== filters.search)
  const start = filters.page * pageSize
  const labels = ['Total projects', 'Projects marked published', 'Draft projects', 'Archived projects']

  return (
    <>
      <div className="page-intro project-editor-heading"><div><h1>Projects</h1><p className="muted">Browse the BOUPROD portfolio and drafts.</p></div>
        <div className="editor-actions"><Button variant="outline" asChild><Link to="/projects/featured">Featured work</Link></Button><Button asChild><Link to="/projects/new"><Plus /> New project</Link></Button></div>
      </div>
      <section className="metric-grid" aria-label="Project totals" aria-busy={options === null}>
        {labels.map((label, index) => (
          <Card key={label} className="metric-card"><CardContent>
            <div className="metric-label">{label}</div>
            <p className="metric-value">{metadata?.counts[index] ?? '—'}</p>
          </CardContent></Card>
        ))}
      </section>
      <section className="project-controls" aria-label="Project filters">
        <label className="field project-search">Search projects
          <span className="project-search-input"><Search aria-hidden="true" size={16} />
            <Input type="search" placeholder="Title or venue" maxLength={120} value={text} onChange={event => setText(event.target.value)} />
          </span>
        </label>
        <label className="field"><span id="project-filter-status">Status</span><select aria-labelledby="project-filter-status" value={filters.status} onChange={event => setFilter('status', event.target.value)}>
          <option value="">All statuses</option>{statuses.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
        </select></label>
        <label className="field"><span id="project-filter-category">Category</span><select aria-labelledby="project-filter-category" disabled={!metadata} value={filters.category} onChange={event => setFilter('category', event.target.value)}>
          <option value="">All categories</option>{metadata?.categories.map(item => <option key={item.id} value={item.id}>{item.name_en}</option>)}
        </select></label>
        <label className="field"><span id="project-filter-series">Event series</span><select aria-labelledby="project-filter-series" disabled={!metadata} value={filters.series} onChange={event => setFilter('series', event.target.value)}>
          <option value="">All series</option>{metadata?.series.map(item => <option key={item.id} value={item.id}>{seriesLabel(item)}</option>)}
        </select></label>
        <label className="field"><span id="project-filter-featured">Featured</span><select aria-labelledby="project-filter-featured" value={filters.featured} onChange={event => setFilter('featured', event.target.value)}>
          <option value="">Any</option><option value="yes">Featured</option><option value="no">Not featured</option>
        </select></label>
        <label className="field"><span id="project-filter-sort">Sort by</span><select aria-labelledby="project-filter-sort" value={filters.sort} onChange={event => setFilter('sort', event.target.value)}>
          <option value="updated">Recently updated</option><option value="newest">Newest event date</option>
          <option value="oldest">Oldest event date</option><option value="title">Project title</option>
        </select></label>
        <Button variant="ghost" onClick={reset} disabled={!text && !filtered && filters.sort === initialFilters.sort}>Reset filters</Button>
      </section>
      <section className="project-results" aria-label="Projects results" aria-busy={loading}>
        <div className="project-results-header">
          <p className="muted" role="status">
            {loading ? 'Loading projects…' : !queryFailed && data ? data.count ? `${start + 1}–${start + data.rows.length} of ${data.count} projects` : '0 projects' : ''}
          </p>
          <div className="project-view-controls" role="group" aria-label="Project view">
            <Button variant={!grid ? 'secondary' : 'ghost'} size="icon" aria-label="List view" aria-pressed={!grid} onClick={() => setView(false)}><List /></Button>
            <Button variant={grid ? 'secondary' : 'ghost'} size="icon" aria-label="Grid view" aria-pressed={grid} onClick={() => setView(true)}><LayoutGrid /></Button>
          </div>
        </div>
        {queryFailed && <div className="overview-error" role="alert"><p>Projects could not be loaded.</p>
          <Button variant="outline" onClick={() => { setOptions(null); setRequest(undefined); setAttempt(value => value + 1) }}>Try again</Button>
        </div>}
        {!loading && !queryFailed && data && (data.rows.length ? (
          <>
            <ProjectResults client={client} rows={data.rows} grid={grid} />
            {data.count > pageSize && <nav className="project-pagination" aria-label="Project pages">
              <Button variant="outline" disabled={!filters.page} onClick={() => setFilters(current => ({ ...current, page: current.page - 1 }))}><ChevronLeft /> Previous</Button>
              <span>Page {filters.page + 1} of {Math.ceil(data.count / pageSize)}</span>
              <Button variant="outline" disabled={start + pageSize >= data.count} onClick={() => setFilters(current => ({ ...current, page: current.page + 1 }))}>Next <ChevronRight /></Button>
            </nav>}
          </>
        ) : (
          <Card><CardContent><div className="empty-message project-empty"><FolderOpen aria-hidden="true" />
            <h2>{filtered ? 'No matching projects' : 'No projects yet'}</h2>
            <p className="muted">{filtered ? 'Change or reset the filters to see more projects.' : 'Projects will appear here after they’re added.'}</p>
          </div></CardContent></Card>
        ))}
      </section>
    </>
  )
}
