import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Images } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import type { Tables } from '@/lib/database.types'
import type { AdminClient } from '@/lib/supabase'
import { AssetPreview } from '@/media/asset-preview'
import { fileSize, MediaDetails } from '@/media/media-details'
import { UploadQueue } from '@/media/upload-queue'

type Asset = Tables<'media_assets'>
type Stats = { total: number; images: number; videos: number; stored_bytes: number }
const pageSize = 12

export default function MediaLibrary({ client }: { client: AdminClient }) {
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState({ search: '', kind: '', sort: 'newest', page: 0 })
  const [revision, setRevision] = useState(0)
  const [selection, setSelection] = useState<Asset | null>(null)
  const [stats, setStats] = useState<Stats | null>(null)
  const [statsError, setStatsError] = useState(false)
  const [list, setList] = useState<{ query: typeof query; items: Asset[]; count: number } | null>(null)
  const [error, setError] = useState(false)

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
    void client.rpc('media_library_stats').abortSignal(signal).single().then(result => {
      if (controller.signal.aborted) return
      setStatsError(Boolean(result.error || !result.data))
      setStats(result.data)
    })
    return () => controller.abort()
  }, [client, revision])

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    const request = client.from('media_assets').select('*', { count: 'exact' })
    if (query.search) request.filter('original_filename', 'imatch', query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    if (query.kind) request.eq('media_type', query.kind)
    if (query.sort === 'filename') request.order('original_filename', { nullsFirst: false })
    else request.order('created_at', { ascending: query.sort === 'oldest' })
    const first = query.page * pageSize
    void request.order('id').range(first, first + pageSize - 1).abortSignal(signal).then(result => {
      if (controller.signal.aborted) return
      if (result.status === 416 && query.page) {
        setQuery(current => ({ ...current, page: 0 }))
      } else if (result.error || result.count === null) setError(true)
      else {
        setError(false)
        setList({ query, items: result.data, count: result.count })
      }
    })
    return () => controller.abort()
  }, [client, query, revision])

  const results = list?.query === query && search.trim() === query.search ? list : null
  const metrics = [
    ['Total assets', stats?.total], ['Images', stats?.images], ['Videos', stats?.videos],
    ['Stored size', stats ? fileSize(stats.stored_bytes) : undefined],
  ]
  const start = query.page * pageSize

  function refresh() {
    setRevision(value => value + 1)
  }

  return <>
    <div className="page-intro"><h1>Media library</h1><p className="muted">Upload and manage reusable photos and clips.</p></div>
    <UploadQueue client={client} onUploaded={refresh} />
    <section className="metric-grid" aria-label="Media totals">
      {metrics.map(([label, value]) => <Card key={label} className="metric-card"><CardContent>
        <div className="metric-label">{label}</div><p className="metric-value">{value ?? '—'}</p>
      </CardContent></Card>)}
    </section>
    {statsError && <div role="alert" className="overview-error"><p>Media totals are unavailable.</p><Button variant="outline" onClick={refresh}>Retry totals</Button></div>}
    <section className="project-controls" aria-label="Media filters">
      <label className="field project-search">Search filenames
        <Input type="search" value={search} maxLength={120} onChange={event => setSearch(event.target.value)} placeholder="Filename" />
      </label>
      <label className="field"><span id="media-filter-kind">Media type</span><select aria-labelledby="media-filter-kind" value={query.kind} onChange={event => {
        setError(false)
        setQuery(current => ({ ...current, kind: event.target.value, page: 0 }))
      }}><option value="">All types</option><option value="image">Image</option><option value="video">Video</option><option value="external_video">External video</option></select></label>
      <label className="field"><span id="media-sort">Sort by</span><select aria-labelledby="media-sort" value={query.sort} onChange={event => {
        setError(false)
        setQuery(current => ({ ...current, sort: event.target.value, page: 0 }))
      }}><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="filename">Filename</option></select></label>
    </section>
    <section className="project-results media-results" aria-label="Media results" aria-busy={!results && !error}>
      {error ? <div role="alert" className="overview-error"><p>Media could not be loaded.</p>
        <Button variant="outline" onClick={() => { setError(false); setList(null); refresh() }}>Try again</Button></div> :
        !results ? <p role="status" className="muted">Loading media…</p> : results.items.length ? <>
          <p className="muted media-result-count" role="status">{start + 1}–{start + results.items.length} of {results.count} assets</p>
          <ul className="project-grid" aria-label="Media assets">
            {results.items.map(asset => <li key={asset.id}>
              <Card className="project-tile media-tile">
                <button type="button" aria-label={`Open ${asset.original_filename || 'media asset'}`} onClick={() => setSelection(asset)}>
                  <AssetPreview client={client} asset={asset} />
                  <span className="media-tile-label">
                    <strong title={asset.original_filename ?? undefined}>{asset.original_filename || 'Untitled asset'}</strong>
                    <span className="muted"><Badge variant="outline" className="project-status">{asset.media_type.replace('_', ' ')}</Badge> {fileSize(asset.file_size_bytes)}</span>
                  </span>
                </button>
              </Card>
            </li>)}
          </ul>
          {results.count > pageSize && <nav className="project-pagination" aria-label="Media pages">
            <Button variant="outline" disabled={!query.page} onClick={() => setQuery(current => ({ ...current, page: current.page - 1 }))}><ChevronLeft /> Previous</Button>
            <span>Page {query.page + 1} of {Math.ceil(results.count / pageSize)}</span>
            <Button variant="outline" disabled={start + pageSize >= results.count} onClick={() => setQuery(current => ({ ...current, page: current.page + 1 }))}>Next <ChevronRight /></Button>
          </nav>}
        </> : <Card><CardContent><div className="empty-message project-empty"><Images aria-hidden="true" />
          <h2>{query.search || query.kind ? 'No matching assets' : 'No media yet'}</h2>
          <p className="muted">{query.search || query.kind ? 'Try a different filename or media type.' : 'Choose files to add your first assets.'}</p>
        </div></CardContent></Card>}
    </section>
    {selection && <MediaDetails key={selection.id} client={client} asset={selection} onClose={() => setSelection(null)} onSaved={refresh} />}
  </>
}
