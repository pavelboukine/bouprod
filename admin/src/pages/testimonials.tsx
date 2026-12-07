import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowLeft, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { publicationStatuses } from '@/lib/publication'
import type { AdminClient } from '@/lib/supabase'
import { OrderButtons } from '@/organizations/organization-components'
import { placementLabel, placements, readTestimonialOrder, readTestimonials } from '@/testimonials/queries'
import { pageSize } from './project-queries'

const initialFilters = { search: '', status: '', placement: '', featured: '', page: 0 }

function TestimonialLabels({ row }: { row: { status: string; placement: string; is_featured: boolean } }) {
  return <div className="project-badges">
    <Badge variant="outline" className="project-status">{row.status}</Badge>
    <Badge variant="outline">{placementLabel(row.placement)}</Badge>
    {row.is_featured && <Badge variant="secondary">Homepage</Badge>}
  </div>
}

export default function Testimonials({ client }: { client: AdminClient }) {
  const [params] = useSearchParams()
  const project = params.get('project')
  const organization = params.get('organization')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState(initialFilters)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{
    query: typeof query; project: string | null; organization: string | null; attempt: number
    data: Awaited<ReturnType<typeof readTestimonials>> | 'error'
  }>()
  const [total, setTotal] = useState<number | null>(null)
  const result = loaded?.query === query && loaded.project === project && loaded.organization === organization &&
    loaded.attempt === attempt && query.search === search.trim() ? loaded.data : null

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const value = search.trim()
      setQuery(previous => previous.search === value ? previous : { ...previous, search: value, page: 0 })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    void readTestimonials(client, query, { project, organization }, signal).then(data => {
      if (controller.signal.aborted) return
      if (query.page && !data.rows.length) setQuery(previous => ({ ...previous, page: 0 }))
      else setLoaded({ query, project, organization, attempt, data })
    }, () => {
      if (!controller.signal.aborted) setLoaded({ query, project, organization, attempt, data: 'error' })
    })
    return () => controller.abort()
  }, [client, query, project, organization, attempt])

  useEffect(() => {
    const controller = new AbortController()
    void client.from('testimonials').select('id', { count: 'exact', head: true })
      .abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(response => {
        if (!controller.signal.aborted) setTotal(response.error ? null : response.count)
      })
    return () => controller.abort()
  }, [client, attempt])

  function filter(key: 'status' | 'placement' | 'featured', value: string) {
    setQuery(previous => ({ ...previous, [key]: value, page: 0 }))
  }

  return <>
    <div className="page-intro project-editor-heading"><div><h1>Testimonials</h1>
      {total !== null && <p className="muted">{total} {total === 1 ? 'testimonial' : 'testimonials'}</p>}</div>
      <div className="editor-actions">
        <Button variant="outline" asChild><Link to="/testimonials/order">Arrange testimonials</Link></Button>
        <Button asChild><Link to="/testimonials/new"><Plus /> New testimonial</Link></Button>
      </div>
    </div>
    <section className="project-controls" aria-label="Testimonial filters">
      <label className="field project-search">Search testimonials<Input type="search" value={search} maxLength={120}
        onChange={event => setSearch(event.target.value)} /></label>
      <label className="field"><span id="testimonial-status">Status</span>
        <select aria-labelledby="testimonial-status" value={query.status} onChange={event => filter('status', event.target.value)}>
          <option value="">All statuses</option>
          {publicationStatuses.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
        </select></label>
      <label className="field"><span id="testimonial-placement">Placement</span>
        <select aria-labelledby="testimonial-placement" value={query.placement} onChange={event => filter('placement', event.target.value)}>
          <option value="">All placements</option>
          {Object.entries(placements).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      <label className="field"><span id="testimonial-featured">Featured</span>
        <select aria-labelledby="testimonial-featured" value={query.featured} onChange={event => filter('featured', event.target.value)}>
          <option value="">Any</option><option value="yes">Featured</option><option value="no">Not featured</option>
        </select></label>
    </section>
    {(project || organization) && <p className="muted relationship-help">Showing testimonials linked to this {project ? 'project' : 'organization'}. <Link to="/testimonials" className="text-link">Show all testimonials</Link></p>}
    <section className="project-results taxonomy-results" aria-label="Testimonial results">
      {!result ? <p role="status">Loading testimonials…</p> : result === 'error' ?
        <div role="alert"><p>Could not load testimonials.</p><Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div> :
        result.rows.length === 0 ? <Card><CardContent><p className="muted">{search || query.status || query.placement || query.featured || project || organization ?
          'No matching testimonials.' : 'No testimonials yet.'}</p></CardContent></Card> :
        <>
          <p className="muted testimonial-results-count" role="status">{result.count} {result.count === 1 ? 'result' : 'results'}</p>
          <ul className="testimonial-list" aria-label="Testimonials">{result.rows.map(row => {
            const french = row.original_language === 'fr'
            const quote = french ? row.quote_fr || row.quote_en : row.quote_en || row.quote_fr
            return <li key={row.id}><Card><CardContent className="testimonial-row">
              <h2><Link to={'/testimonials/' + row.id} className="project-title-link">{row.display_name || 'Untitled testimonial'}</Link></h2>
              <TestimonialLabels row={row} />
              {quote && <p className="muted testimonial-excerpt">{quote}</p>}
              {row.status === 'published' && !result.publicIds.has(row.id) && <p className="muted">Hidden by a linked record</p>}
            </CardContent></Card></li>
          })}</ul>
          {result.count > pageSize && <nav className="project-pagination" aria-label="Testimonial pages">
            <Button variant="outline" disabled={!query.page} onClick={() => setQuery(value => ({ ...value, page: value.page - 1 }))}>Previous</Button>
            <span>Page {query.page + 1} of {Math.ceil(result.count / pageSize)}</span>
            <Button variant="outline" disabled={(query.page + 1) * pageSize >= result.count}
              onClick={() => setQuery(value => ({ ...value, page: value.page + 1 }))}>Next</Button>
          </nav>}
        </>}
    </section>
  </>
}

type OrderedRow = Awaited<ReturnType<typeof readTestimonialOrder>>[number]

export function TestimonialOrder({ client }: { client: AdminClient }) {
  const [rows, setRows] = useState<OrderedRow[] | 'error' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const pending = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    void readTestimonialOrder(client, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(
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
      const response = await client.rpc('save_testimonial_order', {
        expected_order: rows.map(item => item.id), desired_order: desired.map(item => item.id),
      }).abortSignal(AbortSignal.timeout(10000))
      if (response.error?.code === '40001') {
        setRows(null)
        setAttempt(value => value + 1)
        setError('Testimonial order changed in another session. Review the refreshed list and try again.')
      } else if (response.error) setError('Could not save testimonial order. Try again.')
      else { setRows(desired); setNotice('Testimonial order saved.') }
    } catch { setError('Could not save testimonial order. Try again.') }
    finally { pending.current = false; setBusy(false) }
  }

  return <>
    <Link to="/testimonials" className="editor-back project-title-link"><ArrowLeft size={16} /> Testimonials</Link>
    <div className="page-intro"><h1>Arrange testimonials</h1><p className="muted">This order applies to each website placement and the homepage selection.</p></div>
    {busy && <p role="status">Saving testimonial order…</p>}
    {notice && <p role="status" className="editor-feedback">{notice}</p>}
    {error && <p role="alert" className="form-error editor-feedback">{error}</p>}
    {rows === 'error' ? <div role="alert"><p>Could not load testimonial order.</p>
      <Button variant="outline" onClick={() => { setRows(null); setAttempt(value => value + 1) }}>Try again</Button></div> :
      !rows ? <p role="status">Loading testimonials…</p> : !rows.length ? <p className="muted">No testimonials to arrange yet.</p> :
      <ol className="testimonial-list" aria-label="Testimonial order">{rows.map((row, index) => {
        const name = row.display_name || 'Untitled testimonial'
        return <li key={row.id}><Card><CardContent className="testimonial-order-row">
          <div><Link to={'/testimonials/' + row.id} className="project-title-link">{name}</Link><TestimonialLabels row={row} /></div>
          <div className="editor-actions"><OrderButtons label={name} first={index === 0} last={index === rows.length - 1}
            disabled={busy} move={direction => void move(index, direction)} /></div>
        </CardContent></Card></li>
      })}</ol>}
  </>
}
