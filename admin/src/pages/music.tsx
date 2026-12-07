import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowLeft, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { publicationStatuses } from '@/lib/publication'
import type { AdminClient } from '@/lib/supabase'
import { djSetIsPublic, readDJSets, readDJSetOrder } from '@/music/queries'
import { SetThumbnail } from '@/music/video-preview'
import { OrderButtons } from '@/organizations/organization-components'
import { pageSize } from './project-queries'

const initialFilters = { search: '', status: '', featured: '', page: 0 }
const date = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeZone: 'UTC' })

function SetLabels({ set }: { set: { status: string; is_featured: boolean }; }) {
  return <div className="project-badges">
    <Badge variant="outline" className="project-status">{set.status}</Badge>
    {set.is_featured && <Badge variant="secondary">Featured in Music</Badge>}
  </div>
}

export default function Music({ client }: { client: AdminClient }) {
  const [params] = useSearchParams()
  const project = params.get('project')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState(initialFilters)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{
    query: typeof query; project: string | null; attempt: number
    data: Awaited<ReturnType<typeof readDJSets>> | 'error'
  }>()
  const result = loaded?.query === query && loaded.project === project &&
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
    void readDJSets(client, query, project, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(data => {
      if (controller.signal.aborted) return
      if (query.page && !data.rows.length) setQuery(previous => ({ ...previous, page: 0 }))
      else setLoaded({ query, project, attempt, data })
    }, () => {
      if (!controller.signal.aborted) setLoaded({ query, project, attempt, data: 'error' })
    })
    return () => controller.abort()
  }, [client, query, project, attempt])

  return <>
    <div className="page-intro project-editor-heading"><h1>Music</h1>
      <div className="editor-actions">
        <Button variant="outline" asChild><Link to="/music/order">Arrange DJ sets</Link></Button>
        <Button asChild><Link to="/music/new"><Plus /> New DJ set</Link></Button>
      </div>
    </div>
    <section className="project-controls" aria-label="DJ set filters">
      <label className="field project-search">Search DJ sets<Input type="search" value={search} maxLength={120}
        onChange={event => setSearch(event.target.value)} /></label>
      <label className="field"><span id="music-status">Status</span>
        <select aria-labelledby="music-status" value={query.status} onChange={event => setQuery(value => ({ ...value, status: event.target.value, page: 0 }))}>
          <option value="">All statuses</option>
          {publicationStatuses.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
        </select></label>
      <label className="field"><span id="music-featured">Featured</span>
        <select aria-labelledby="music-featured" value={query.featured} onChange={event => setQuery(value => ({ ...value, featured: event.target.value, page: 0 }))}>
          <option value="">Any</option><option value="yes">Featured</option><option value="no">Not featured</option>
        </select></label>
    </section>
    {project && <p className="muted relationship-help">Showing DJ sets linked to this project. <Link to="/music" className="text-link">Show all DJ sets</Link></p>}
    <section className="project-results taxonomy-results" aria-label="DJ set results">
      {!result ? <p role="status">Loading DJ sets…</p> : result === 'error' ?
        <div role="alert"><p>Could not load DJ sets.</p><Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div> :
        result.rows.length === 0 ? <Card><CardContent><p className="muted">{search || query.status || query.featured || project ?
          'No matching DJ sets.' : 'No recorded DJ sets yet.'}</p></CardContent></Card> :
        <>
          <ul className="project-grid taxonomy-grid" aria-label="DJ sets">{result.rows.map(set => <li key={set.id}>
            <Card className="project-tile"><SetThumbnail client={client} thumbnail={set.thumbnail} videoId={set.youtube_video_id} />
              <CardContent className="project-tile-content">
                <h2><Link to={'/music/' + set.id} className="project-title-link">{set.title || 'Untitled DJ set'}</Link></h2>
                {(set.artist_name || set.recording_date) && <p className="muted">
                  {[set.artist_name, set.recording_date && date.format(new Date(set.recording_date))].filter(Boolean).join(' · ')}
                </p>}
                <SetLabels set={set} />
                {set.status === 'published' && !djSetIsPublic(set) && <p className="muted">Hidden by project</p>}
              </CardContent>
            </Card>
          </li>)}</ul>
          {result.count > pageSize && <nav className="project-pagination" aria-label="DJ set pages">
            <Button variant="outline" disabled={!query.page} onClick={() => setQuery(value => ({ ...value, page: value.page - 1 }))}>Previous</Button>
            <span>Page {query.page + 1} of {Math.ceil(result.count / pageSize)}</span>
            <Button variant="outline" disabled={(query.page + 1) * pageSize >= result.count}
              onClick={() => setQuery(value => ({ ...value, page: value.page + 1 }))}>Next</Button>
          </nav>}
        </>}
    </section>
  </>
}

type OrderedSet = Awaited<ReturnType<typeof readDJSetOrder>>[number]

export function DJSetOrder({ client }: { client: AdminClient }) {
  const [rows, setRows] = useState<OrderedSet[] | 'error' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const pending = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    void readDJSetOrder(client, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(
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
      const response = await client.rpc('save_dj_set_order', {
        expected_order: rows.map(item => item.id), desired_order: desired.map(item => item.id),
      }).abortSignal(AbortSignal.timeout(10000))
      if (response.error?.code === '40001') {
        setRows(null)
        setAttempt(value => value + 1)
        setError('DJ set order changed in another session. Review the refreshed list and try again.')
      } else if (response.error) setError('Could not save the DJ set order. Try again.')
      else { setRows(desired); setNotice('DJ set order saved.') }
    } catch { setError('Could not save the DJ set order. Try again.') }
    finally { pending.current = false; setBusy(false) }
  }

  return <>
    <Link to="/music" className="editor-back project-title-link"><ArrowLeft size={16} /> Music</Link>
    <div className="page-intro"><h1>Arrange DJ sets</h1><p className="muted">The same order applies to the Music collection and its featured selection.</p></div>
    {busy && <p role="status">Saving DJ set order…</p>}
    {notice && <p role="status" className="editor-feedback">{notice}</p>}
    {error && <p role="alert" className="form-error editor-feedback">{error}</p>}
    {rows === 'error' ? <div role="alert"><p>Could not load the DJ set order.</p>
      <Button variant="outline" onClick={() => { setRows(null); setAttempt(value => value + 1) }}>Try again</Button></div> :
      !rows ? <p role="status">Loading DJ sets…</p> : !rows.length ? <p className="muted">No DJ sets to arrange yet.</p> :
      <ol className="testimonial-list" aria-label="DJ set order">{rows.map((set, index) => {
        const title = set.title || 'Untitled DJ set'
        return <li key={set.id}><Card><CardContent className="testimonial-order-row">
          <div><Link to={'/music/' + set.id} className="project-title-link">{title}</Link>
            {set.artist_name && <p className="muted">{set.artist_name}</p>}
            <SetLabels set={set} /></div>
          <div className="editor-actions"><OrderButtons label={title} first={index === 0} last={index === rows.length - 1}
            disabled={busy} move={direction => void move(index, direction)} /></div>
        </CardContent></Card></li>
      })}</ol>}
  </>
}
