import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import type { Tables } from '@/lib/database.types'
import type { AdminClient } from '@/lib/supabase'
import { AssetPreview } from './asset-preview'
import { mediaPageQuery, mediaPageSize } from './media-queries'

type Asset = Tables<'media_assets'>

export function MediaPicker({ client, cover, logo = false, thumbnail = false, capabilityCover = false, associated, currentCover, onClose, onSelect }: {
  client: AdminClient; cover: boolean; logo?: boolean; thumbnail?: boolean; capabilityCover?: boolean; associated: Set<string>; currentCover?: string
  onClose: () => void; onSelect: (assets: Asset[]) => Promise<void>
}) {
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState({ search: '', kind: cover ? 'image' : '', sort: 'newest', page: 0 })
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ query: typeof query; count: number; assets: Asset[] } | 'error' | null>(null)
  const [selected, setSelected] = useState<Asset[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const value = search.trim()
      setQuery(current => current.search === value ? current : { ...current, page: 0, search: value })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    const request = mediaPageQuery(client, query)
    if (logo || thumbnail || capabilityCover) request.eq('storage_bucket', 'bouprod-media')
    void request.abortSignal(signal).then(response => {
      if (controller.signal.aborted) return
      if (response.status === 416 && query.page) setQuery(current => ({ ...current, page: 0 }))
      else if (response.error || response.count === null) setResult('error')
      else setResult({ query, count: response.count, assets: response.data })
    })
    return () => controller.abort()
  }, [client, query, retry, logo, thumbnail, capabilityCover])

  const current = result && result !== 'error' && result.query === query && search.trim() === query.search ? result : null
  const chosen = selected.filter(asset => cover ? asset.id !== currentCover : !associated.has(asset.id))

  async function submit() {
    if (saving || !chosen.length) return
    setSaving(true)
    setError('')
    try {
      await onSelect(chosen)
      onClose()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save the selection. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return <Sheet open onOpenChange={open => { if (!open && !saving) onClose() }}>
    <SheetContent className="media-details gallery-picker" side="right">
      <header>
        <SheetTitle>{thumbnail ? 'Choose custom thumbnail' : logo ? 'Choose organization logo' : cover ? 'Choose cover image' : 'Select from Media Library'}</SheetTitle>
        <SheetDescription>{capabilityCover ? 'Choose one image to use as the capability cover.' : thumbnail ? 'Choose an image for this DJ set.' : logo ? 'Choose one image to use as the organization logo.' : cover ? 'Choose one image to represent this project.' : 'Choose reusable assets to add to this gallery.'}</SheetDescription>
      </header>
      <div className="project-controls">
        <label className="field">Search filenames<Input type="search" value={search} maxLength={120} onChange={event => {
          setSearch(event.target.value)
        }} /></label>
        {!cover && <label className="field"><span id="picker-media-type">Media type</span>
          <select aria-labelledby="picker-media-type" value={query.kind} onChange={event => {
            setResult(null)
            setQuery(previous => ({ ...previous, kind: event.target.value, page: 0 }))
          }}>
            <option value="">All types</option><option value="image">Images</option><option value="videos">Videos</option>
          </select></label>}
      </div>
      {result === 'error' ? <div role="alert">
        <p>Could not load the Media Library.</p>
        <Button variant="outline" onClick={() => { setResult(null); setRetry(value => value + 1) }}>Retry library</Button>
      </div> : !current ? <p role="status" className="muted">Loading media…</p> :
        current.assets.length ? <div className="project-results">
          <ul className="project-grid" aria-label="Available media">
            {current.assets.map(asset => {
              const attached = cover ? asset.id === currentCover : associated.has(asset.id)
              const name = asset.original_filename || 'Untitled asset'
              return <li key={asset.id}><button type="button" className="picker-asset"
                aria-label={name} aria-pressed={attached || chosen.some(item => item.id === asset.id)} disabled={attached || saving}
                onClick={() => setSelected(items => cover ? [asset] :
                  items.some(item => item.id === asset.id) ? items.filter(item => item.id !== asset.id) : [...items, asset])}>
                <AssetPreview client={client} asset={asset} />
                <span title={name}>{name}</span>
                {attached && <small>{thumbnail ? 'Current thumbnail' : logo ? 'Current logo' : cover ? 'Current cover' : 'In gallery'}</small>}
              </button></li>
            })}
          </ul>
          {current.count > mediaPageSize && <nav aria-label="Media picker pages" className="project-pagination">
            <Button variant="outline" disabled={!query.page} onClick={() => setQuery(current => ({ ...current, page: current.page - 1 }))}>Previous</Button>
            <span>Page {query.page + 1} of {Math.ceil(current.count / mediaPageSize)}</span>
            <Button variant="outline" disabled={(query.page + 1) * mediaPageSize >= current.count} onClick={() => setQuery(current => ({ ...current, page: current.page + 1 }))}>Next</Button>
          </nav>}
        </div> : <p className="muted">No matching assets.</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="editor-actions">
        <Button onClick={() => void submit()} disabled={!chosen.length || saving}>
          {saving ? 'Saving…' : thumbnail ? 'Use thumbnail' : logo ? 'Use logo' : cover ? 'Set cover' : `Attach selected (${chosen.length})`}
        </Button>
      </div>
    </SheetContent>
  </Sheet>
}
