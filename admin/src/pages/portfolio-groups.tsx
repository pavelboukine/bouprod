import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Plus, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import type { AdminClient } from '@/lib/supabase'
import { fetchGroups, groups } from './portfolio-group-queries'
import type { GroupKind } from './portfolio-group-queries'
import { pageSize, statuses } from './project-queries'

export default function PortfolioGroups({ client, kind }: { client: AdminClient; kind: GroupKind }) {
  const section = groups[kind]
  const category = kind === 'category'
  const [text, setText] = useState('')
  const [filters, setFilters] = useState({ search: '', status: '', page: 0 })
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ kind: GroupKind; filters: typeof filters; attempt: number; data: Awaited<ReturnType<typeof fetchGroups>> | 'error' }>()
  const result = loaded?.kind === kind && loaded.filters === filters && loaded.attempt === attempt && text.trim() === filters.search ? loaded.data : null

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
    void fetchGroups(client, kind, filters, signal).then(data => {
      if (controller.signal.aborted) return
      if (filters.page && !data.rows.length) {
        setFilters(current => current === filters ? { ...current, page: 0 } : current)
        return
      }
      setLoaded({ kind, filters, attempt, data })
    }, () => {
      if (!controller.signal.aborted) setLoaded({ kind, filters, attempt, data: 'error' })
    })
    return () => controller.abort()
  }, [client, kind, filters, attempt])

  return <>
    <div className="page-intro project-editor-heading"><div><h1>{section.title}</h1></div>
      <Button asChild><Link to={section.path + '/new'}><Plus /> New {section.name}</Link></Button>
    </div>
    {!category && <section className="project-controls" aria-label="Event series filters">
      <label className="field project-search">Search event series
        <span className="project-search-input"><Search aria-hidden="true" size={16} />
          <Input type="search" placeholder="English or French title" maxLength={120} value={text} onChange={event => setText(event.target.value)} />
        </span>
      </label>
      <label className="field"><span id="series-filter-status">Status</span><select aria-labelledby="series-filter-status" value={filters.status} onChange={event => setFilters(current => ({ ...current, status: event.target.value, page: 0 }))}>
        <option value="">All statuses</option>
        {statuses.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
      </select></label>
    </section>}
    <section className="project-results taxonomy-results" aria-label={section.title + ' results'} aria-busy={!result}>
      {!result ? <p role="status" className="muted">Loading {section.title.toLowerCase()}…</p> : result === 'error' ?
        <div role="alert"><p>Could not load {section.title.toLowerCase()}.</p><Button variant="outline" onClick={() => setAttempt(current => current + 1)}>Try again</Button></div> :
        !result.rows.length ? <Card><CardContent><p className="muted">{filters.search || filters.status ? 'No matching event series.' : `No ${section.title.toLowerCase()} yet.`}</p></CardContent></Card> :
        category ? <div className="project-table-scroll" tabIndex={0} role="region" aria-label="Scrollable categories">
          <table className="project-table category-table"><thead><tr><th scope="col">English name</th><th scope="col">French name</th><th scope="col">Order</th><th scope="col">Projects</th></tr></thead>
            <tbody>{result.rows.map(row => <tr key={row.id}>
              <th scope="row"><Link className="project-title-link" to={section.path + '/' + row.id}>{row.title}</Link></th>
              <td>{row.french}</td><td>{row.order}</td><td>{row.projects}</td>
            </tr>)}</tbody>
          </table>
        </div> : <ul className="project-grid taxonomy-grid" aria-label="Event series cards">
          {result.rows.map(row => <li key={row.id}><Card className="taxonomy-tile"><CardContent className="project-tile-content">
            <h2><Link className="project-title-link" to={section.path + '/' + row.id}>{row.title}</Link></h2>
            {row.french && row.french !== row.title && <p className="muted" lang="fr">{row.french}</p>}
            <div className="project-badges"><Badge variant="outline" className="project-status">{row.status}</Badge></div>
            <p className="muted">{row.projects} {row.projects === 1 ? 'project' : 'projects'} · {row.published} published</p>
          </CardContent></Card></li>)}
        </ul>}
      {result && result !== 'error' && result.count > pageSize && <nav className="project-pagination" aria-label={section.title + ' pages'}>
        <Button variant="outline" disabled={!filters.page} onClick={() => setFilters(current => ({ ...current, page: current.page - 1 }))}>Previous</Button>
        <span>Page {filters.page + 1} of {Math.ceil(result.count / pageSize)}</span>
        <Button variant="outline" disabled={(filters.page + 1) * pageSize >= result.count} onClick={() => setFilters(current => ({ ...current, page: current.page + 1 }))}>Next</Button>
      </nav>}
    </section>
  </>
}
