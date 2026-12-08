import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { inboxFilters, inquiryStatuses, inquiryTypes, label, readInbox, received } from '@/inquiries/queries'
import type { AdminClient } from '@/lib/supabase'
import { pageSize } from './project-queries'

export default function Inquiries({ client }: { client: AdminClient }) {
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState(inboxFilters)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{
    query: typeof query; attempt: number; data: Awaited<ReturnType<typeof readInbox>> | 'error'
  }>()
  const [newCount, setNewCount] = useState<number | null>(null)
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
    void readInbox(client, query, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(data => {
      if (controller.signal.aborted) return
      if (query.page && !data.rows.length) setQuery(previous => ({ ...previous, page: 0 }))
      else setLoaded({ query, attempt, data })
    }, () => {
      if (!controller.signal.aborted) setLoaded({ query, attempt, data: 'error' })
    })
    return () => controller.abort()
  }, [client, query, attempt])

  useEffect(() => {
    const controller = new AbortController()
    void client.from('inquiries').select('id', { head: true, count: 'exact' }).eq('status', 'new')
      .abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(response => {
        if (!controller.signal.aborted) setNewCount(response.error ? null : response.count)
      })
    return () => controller.abort()
  }, [client, attempt])

  return <>
    <div className="page-intro"><h1>Inquiries</h1>
      {newCount !== null && <p className="muted">{newCount} new {newCount === 1 ? 'inquiry' : 'inquiries'}</p>}</div>
    <section className="project-controls" aria-label="Inquiry filters">
      <label className="field project-search">Search inquiries<Input type="search" value={search} maxLength={120}
        onChange={event => setSearch(event.target.value)} /></label>
      <label className="field"><span id="inquiry-type-filter">Type</span>
        <select aria-labelledby="inquiry-type-filter" value={query.type}
          onChange={event => setQuery(previous => ({ ...previous, type: event.target.value, page: 0 }))}>
          <option value="">All types</option>
          {Object.entries(inquiryTypes).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select></label>
      <label className="field"><span id="inquiry-status-filter">Status</span>
        <select aria-labelledby="inquiry-status-filter" value={query.status}
          onChange={event => setQuery(previous => ({ ...previous, status: event.target.value, page: 0 }))}>
          <option value="">All statuses</option>
          {Object.entries(inquiryStatuses).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select></label>
    </section>
    <section className="taxonomy-results" aria-label="Inquiry results">
      {!result ? <p role="status">Loading inquiries…</p> : result === 'error' ?
        <div role="alert"><p>Could not load inquiries.</p><Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div> :
        result.rows.length === 0 ? <Card><CardContent><p className="muted">{search || query.type || query.status ?
          'No matching inquiries.' : 'No inquiries yet.'}</p></CardContent></Card> : <>
          <ul className="inquiry-list" aria-label="Inquiries">{result.rows.map(row => <li key={row.id}>
            <Card className={row.status === 'new' ? 'inquiry-new' : undefined}>
              <CardContent className="inquiry-row">
                <div><h2><Link to={'/inquiries/' + row.id} className="project-title-link">{row.first_name} {row.last_name}</Link></h2>
                  <p className="muted">{row.email}</p>
                  {(row.organization || row.event_type) && <p>{[row.organization, row.event_type].filter(Boolean).join(' · ')}</p>}</div>
                <div className="inquiry-row-summary">
                  <div className="project-badges"><Badge variant={row.status === 'new' ? 'default' : 'outline'}>{label(inquiryStatuses, row.status)}</Badge>
                    <Badge variant="outline">{label(inquiryTypes, row.inquiry_type)}</Badge></div>
                  <time className="muted" dateTime={row.created_at}>{received(row.created_at)}</time></div>
              </CardContent>
            </Card>
          </li>)}</ul>
          {result.count > pageSize && <nav className="project-pagination" aria-label="Inquiry pages">
            <Button variant="outline" disabled={!query.page} onClick={() => setQuery(value => ({ ...value, page: value.page - 1 }))}>Previous</Button>
            <span>Page {query.page + 1} of {Math.ceil(result.count / pageSize)}</span>
            <Button variant="outline" disabled={(query.page + 1) * pageSize >= result.count}
              onClick={() => setQuery(value => ({ ...value, page: value.page + 1 }))}>Next</Button>
          </nav>}
        </>}
    </section>
  </>
}
