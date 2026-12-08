import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ArrowLeft, Image, Plus } from 'lucide-react'
import { placementLabel, placementLabels, readCapabilities, readCapabilityOrder } from '@/capabilities/queries'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { publicationStatuses } from '@/lib/publication'
import type { AdminClient } from '@/lib/supabase'
import { AssetPreview } from '@/media/asset-preview'
import { OrderButtons } from '@/organizations/organization-components'
import { pageSize } from './project-queries'

const initialFilters = { search: '', status: '', placement: '', page: 0 }

function title(record: { title_en: string | null; title_fr: string | null }) {
  return record.title_en || record.title_fr || 'Untitled capability'
}

function Labels({ record }: { record: { status: string; placement: string } }) {
  return <div className="project-badges"><Badge variant="outline" className="project-status">{record.status}</Badge>
    <Badge variant="outline">{placementLabel(record.placement)}</Badge></div>
}

export default function Capabilities({ client }: { client: AdminClient }) {
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState(initialFilters)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{
    query: typeof query; attempt: number; data: Awaited<ReturnType<typeof readCapabilities>> | 'error'
  }>()
  const result = loaded?.query === query && loaded.attempt === attempt && query.search === search.trim() ? loaded.data : null

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const value = search.trim()
      setQuery(previous => previous.search === value ? previous : { ...previous, search: value, page: 0 })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    const controller = new AbortController()
    void readCapabilities(client, query, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(data => {
      if (controller.signal.aborted) return
      if (query.page && !data.rows.length) setQuery(previous => ({ ...previous, page: 0 }))
      else setLoaded({ query, attempt, data })
    }, () => {
      if (!controller.signal.aborted) setLoaded({ query, attempt, data: 'error' })
    })
    return () => controller.abort()
  }, [client, query, attempt])

  return <>
    <div className="page-intro project-editor-heading"><h1>Capabilities</h1>
      <div className="editor-actions">
        <Button variant="outline" asChild><Link to="/capabilities/order">Arrange capabilities</Link></Button>
        <Button asChild><Link to="/capabilities/new"><Plus /> New capability</Link></Button>
      </div>
    </div>
    <section className="project-controls" aria-label="Capability filters">
      <label className="field project-search">Search capabilities<Input type="search" value={search} maxLength={120}
        onChange={event => setSearch(event.target.value)} /></label>
      <label className="field"><span id="capability-status">Status</span>
        <select aria-labelledby="capability-status" value={query.status} onChange={event => setQuery(value => ({ ...value, status: event.target.value, page: 0 }))}>
          <option value="">All statuses</option>
          {publicationStatuses.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
        </select></label>
      <label className="field"><span id="capability-placement">Website section</span>
        <select aria-labelledby="capability-placement" value={query.placement} onChange={event => setQuery(value => ({ ...value, placement: event.target.value, page: 0 }))}>
          <option value="">All sections</option>
          {Object.entries(placementLabels).map(([value, label]) => <option key={value} value={value}>{value === 'both' ? 'Both only' : label}</option>)}
        </select></label>
    </section>
    <section className="taxonomy-results" aria-label="Capability results">
      {!result ? <p role="status">Loading capabilities…</p> : result === 'error' ?
        <div role="alert"><p>Could not load capabilities.</p><Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div> :
        result.rows.length === 0 ? <Card><CardContent><p className="muted">{search || query.status || query.placement ?
          'No matching capabilities.' : 'No capabilities yet.'}</p></CardContent></Card> : <>
          <ul className="testimonial-list" aria-label="Capabilities">{result.rows.map(record => <li key={record.id}><Card>
            <CardContent className="capability-list-row">
              <div className="featured-image" aria-hidden="true">{record.cover ?
                <AssetPreview key={record.cover.id} client={client} asset={record.cover} thumbnailOnly /> :
                <div className="project-cover"><Image size={20} /></div>}</div>
              <div><h2><Link to={'/capabilities/' + record.id} className="project-title-link">{title(record)}</Link></h2><Labels record={record} /></div>
            </CardContent>
          </Card></li>)}</ul>
          {result.count > pageSize && <nav className="project-pagination" aria-label="Capability pages">
            <Button variant="outline" disabled={!query.page} onClick={() => setQuery(value => ({ ...value, page: value.page - 1 }))}>Previous</Button>
            <span>Page {query.page + 1} of {Math.ceil(result.count / pageSize)}</span>
            <Button variant="outline" disabled={(query.page + 1) * pageSize >= result.count}
              onClick={() => setQuery(value => ({ ...value, page: value.page + 1 }))}>Next</Button>
          </nav>}
        </>}
    </section>
  </>
}

type OrderedCapability = Awaited<ReturnType<typeof readCapabilityOrder>>[number]

export function CapabilityOrder({ client }: { client: AdminClient }) {
  const [rows, setRows] = useState<OrderedCapability[] | 'error' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const pending = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    void readCapabilityOrder(client, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(
      data => { if (!controller.signal.aborted) setRows(data) },
      () => { if (!controller.signal.aborted) setRows('error') },
    )
    return () => controller.abort()
  }, [client, attempt])

  async function move(index: number, direction: number) {
    if (!Array.isArray(rows) || pending.current) return
    const desired = [...rows]
    const [row] = desired.splice(index, 1)
    desired.splice(index + direction, 0, row)
    pending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await client.rpc('save_capability_order', {
        expected_order: rows.map(item => item.id), desired_order: desired.map(item => item.id),
      }).abortSignal(AbortSignal.timeout(10000))
      if (response.error?.code === '40001') {
        setRows(null)
        setAttempt(value => value + 1)
        setError('Capability order changed in another session. Review the refreshed list and try again.')
      } else if (response.error) setError('Could not save capability order. Try again.')
      else { setRows(desired); setNotice('Capability order saved.') }
    } catch { setError('Could not save capability order. Try again.') }
    finally { pending.current = false; setBusy(false) }
  }

  return <>
    <Link to="/capabilities" className="editor-back project-title-link"><ArrowLeft size={16} /> Capabilities</Link>
    <div className="page-intro"><h1>Arrange capabilities</h1><p className="muted">The same order applies in Production and Weddings.</p></div>
    {busy && <p role="status">Saving capability order…</p>}
    {notice && <p role="status" className="editor-feedback">{notice}</p>}
    {error && <p role="alert" className="form-error editor-feedback">{error}</p>}
    {rows === 'error' ? <div role="alert"><p>Could not load capability order.</p>
      <Button variant="outline" onClick={() => { setRows(null); setAttempt(value => value + 1) }}>Try again</Button></div> :
      !rows ? <p role="status">Loading capabilities…</p> : !rows.length ? <p className="muted">No capabilities to arrange yet.</p> :
      <ol className="testimonial-list" aria-label="Capability order">{rows.map((record, index) => <li key={record.id}><Card>
        <CardContent className="testimonial-order-row">
          <div><Link to={'/capabilities/' + record.id} className="project-title-link">{title(record)}</Link><Labels record={record} /></div>
          <div className="editor-actions"><OrderButtons label={title(record)} first={index === 0} last={index === rows.length - 1}
            disabled={busy} move={direction => void move(index, direction)} /></div>
        </CardContent>
      </Card></li>)}</ol>}
  </>
}
