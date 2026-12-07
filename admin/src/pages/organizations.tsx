import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ArrowLeft, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { publicationStatuses } from '@/lib/publication'
import type { AdminClient } from '@/lib/supabase'
import { LogoPreview, OrderButtons, OrganizationPages, OrganizationPicker, OrganizationStatus } from '@/organizations/organization-components'
import { readFeaturedOrganizations, searchOrganizations } from '@/organizations/queries'
import type { Organization } from '@/organizations/queries'

export default function Organizations({ client }: { client: AdminClient }) {
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState({ search: '', status: '', page: 0, attempt: 0 })
  const [loaded, setLoaded] = useState<{ query: typeof query; result: Awaited<ReturnType<typeof searchOrganizations>> } | null>()
  const current = loaded?.query === query && query.search === search.trim() ? loaded.result : null

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const value = search.trim()
      setQuery(previous => previous.search === value ? previous : { ...previous, search: value, page: 0 })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    const controller = new AbortController()
    void searchOrganizations(client, query, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(
      result => {
        if (controller.signal.aborted) return
        if (query.page && !result.rows.length) setQuery(previous => ({ ...previous, page: 0 }))
        else setLoaded({ query, result })
      },
      () => { if (!controller.signal.aborted) setLoaded(null) },
    )
    return () => controller.abort()
  }, [client, query])

  return <>
    <div className="page-intro project-editor-heading"><h1>Partners &amp; Clients</h1>
      <div className="editor-actions">
        <Button asChild variant="outline"><Link to="/organizations/featured">Homepage organizations</Link></Button>
        <Button asChild><Link to="/organizations/new"><Plus /> New organization</Link></Button>
      </div>
    </div>
    <section className="project-controls" aria-label="Organization filters">
      <label className="field project-search">Search organizations<Input type="search" value={search} maxLength={120} onChange={event => setSearch(event.target.value)} /></label>
      <label className="field"><span id="organization-status-filter">Status</span>
        <select aria-labelledby="organization-status-filter" value={query.status} onChange={event => setQuery(previous => ({ ...previous, status: event.target.value, page: 0 }))}>
          <option value="">All statuses</option>
          {publicationStatuses.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
        </select></label>
    </section>
    <section className="project-results taxonomy-results" aria-label="Organization results">
      {loaded === null ? <div role="alert"><p>Could not load organizations.</p>
        <Button variant="outline" onClick={() => { setLoaded(undefined); setQuery(previous => ({ ...previous, attempt: previous.attempt + 1 })) }}>Try again</Button></div> :
        !current ? <p role="status">Loading organizations…</p> : current.rows.length ?
        <ul className="project-grid taxonomy-grid" aria-label="Organizations">{current.rows.map(organization => {
          const count = organization.project_organizations[0]?.count ?? 0
          return <li key={organization.id}><Card className="organization-card">
            <LogoPreview client={client} logo={organization.logo} />
            <CardContent className="project-tile-content">
              <h2><Link to={'/organizations/' + organization.id} className="project-title-link">{organization.name}</Link></h2>
              <div className="project-badges"><OrganizationStatus status={organization.status} />
                {organization.is_featured && <Badge variant="secondary">Homepage</Badge>}</div>
              <p className="muted">{count} {count === 1 ? 'project' : 'projects'}</p>
            </CardContent>
          </Card></li>
        })}</ul> : <Card><CardContent><p className="muted">{query.search || query.status ? 'No matching organizations.' : 'No organizations yet.'}</p></CardContent></Card>}
      {current && <OrganizationPages page={query.page} count={current.count}
        onChange={page => setQuery(previous => ({ ...previous, page }))} />}
    </section>
  </>
}

export function FeaturedOrganizations({ client }: { client: AdminClient }) {
  const [rows, setRows] = useState<Organization[] | 'error' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [picker, setPicker] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const pending = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    void readFeaturedOrganizations(client, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(
      data => { if (!controller.signal.aborted) setRows(data) },
      () => { if (!controller.signal.aborted) setRows('error') },
    )
    return () => controller.abort()
  }, [client, attempt])

  async function save(desired: Organization[]) {
    if (!Array.isArray(rows) || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { error } = await client.rpc('save_featured_organizations', {
        expected_order: rows.map(item => item.id), desired_order: desired.map(item => item.id),
      }).abortSignal(AbortSignal.timeout(10000))
      if (error?.code === '40001') {
        setRows(null)
        setAttempt(value => value + 1)
        throw new Error('Homepage selection changed in another session. Review the refreshed list and try again.')
      }
      if (error) throw new Error('Could not save homepage organizations. Try again.')
      setRows(desired)
      setNotice('Homepage selection saved.')
    } finally { pending.current = false; setBusy(false) }
  }

  function edit(desired: Organization[]) {
    void save(desired).catch(cause => setError(cause instanceof Error ? cause.message : 'Could not save homepage organizations.'))
  }

  return <>
    <Link to="/organizations" className="editor-back project-title-link"><ArrowLeft size={16} /> Partners &amp; Clients</Link>
    <div className="page-intro project-editor-heading"><div><h1>Homepage organizations</h1>
      <p className="muted">Select and order the organizations for the homepage. Visitors see published selections.</p></div>
      <Button disabled={!Array.isArray(rows) || busy} onClick={() => setPicker(true)}><Plus /> Add organization</Button>
    </div>
    {error && <p role="alert" className="editor-feedback form-error">{error}</p>}
    {notice && <p role="status" className="editor-feedback">{notice}</p>}
    {busy && <p role="status">Saving homepage selection…</p>}
    {rows === 'error' ? <div role="alert"><p>Could not load homepage organizations.</p>
      <Button variant="outline" onClick={() => { setRows(null); setAttempt(value => value + 1) }}>Try again</Button></div> :
      !rows ? <p role="status">Loading homepage organizations…</p> : !rows.length ? <Card><CardContent><p className="muted">No homepage organizations yet.</p></CardContent></Card> :
      <ol className="featured-list" aria-label="Featured organizations">{rows.map((item, index) => <li key={item.id}><Card>
        <CardContent className="featured-row"><LogoPreview client={client} logo={item.logo} />
          <div><Link to={'/organizations/' + item.id} className="project-title-link">{item.name}</Link><div><OrganizationStatus status={item.status} /></div></div>
          <div className="editor-actions">
            <OrderButtons label={item.name} first={index === 0} last={index === rows.length - 1} disabled={busy} move={direction => {
              const next = [...rows]
              next.splice(index, 1)
              next.splice(index + direction, 0, item)
              edit(next)
            }} />
            <Button variant="ghost" disabled={busy} aria-label={`Remove ${item.name} from homepage`} onClick={() => edit(rows.filter(row => row.id !== item.id))}>Remove</Button>
          </div>
        </CardContent>
      </Card></li>)}</ol>}
    {picker && <OrganizationPicker client={client} featured onClose={() => setPicker(false)} onSelect={async item => {
      if (!Array.isArray(rows)) throw new Error('Wait for the homepage selection to reload.')
      await save([...rows, item])
    }} />}
  </>
}
