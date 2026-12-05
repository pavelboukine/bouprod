import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Image } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import type { Tables } from '@/lib/database.types'
import type { AdminClient } from '@/lib/supabase'
import { AssetPreview } from './asset-preview'
import { MediaPicker } from './media-picker'
import { UploadQueue } from './upload-queue'

type Asset = Tables<'media_assets'>
type ProjectMedia = { cover: Asset | null; gallery: Asset[] }

async function readMedia(client: AdminClient, projectId: string, signal: AbortSignal) {
  const media: ProjectMedia = { cover: null, gallery: [] }
  const size = 200
  for (let offset = 0; ; offset += size) {
    const result = await client.from('project_media').select('placement,media_assets(*)')
      .eq('project_id', projectId).order('display_order').order('media_asset_id').order('placement')
      .range(offset, offset + size - 1).abortSignal(signal)
    if (offset && result.status === 416) return media
    if (result.error || result.data.some(link => !link.media_assets)) throw new Error('Project media is unavailable.')
    for (const link of result.data) {
      if (!link.media_assets) continue
      if (link.placement === 'cover') media.cover = link.media_assets
      else media.gallery.push(link.media_assets)
    }
    if (result.data.length < size) return media
  }
}

function filename(asset: Asset) {
  return asset.original_filename || (asset.media_type === 'external_video' ? 'External video' : 'Untitled asset')
}

export function ProjectMedia({ client, projectId, published, onActivityChange }: {
  client: AdminClient; projectId: string; published: boolean; onActivityChange: (active: boolean) => void
}) {
  const [media, setMedia] = useState<ProjectMedia | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [waiting, setWaiting] = useState(0)
  const [message, setMessage] = useState('')
  const [picker, setPicker] = useState<'cover' | 'gallery' | null>(null)
  const [preview, setPreview] = useState<Asset | null>(null)
  const [uploadActive, setUploadActive] = useState(false)
  const serial = useRef(Promise.resolve())
  const lifetime = useRef<AbortController | null>(null)
  const drag = useRef<string | null>(null)
  const busy = waiting > 0

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void readMedia(client, projectId, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(
      data => { if (!controller.signal.aborted) { setMedia(data); setLoadFailed(false) } },
      () => { if (!controller.signal.aborted) setLoadFailed(true) },
    )
    return () => controller.abort()
  }, [client, projectId, reload])

  useEffect(() => {
    onActivityChange(uploadActive || busy)
    return () => onActivityChange(false)
  }, [uploadActive, busy, onActivityChange])

  function save(change: (current: ProjectMedia) => ProjectMedia, observed?: ProjectMedia) {
    const controller = lifetime.current
    setWaiting(count => count + 1)
    setMessage('')
    const task = serial.current.then(async () => {
      controller?.signal.throwIfAborted()
      const signal = AbortSignal.any([controller?.signal ?? new AbortController().signal, AbortSignal.timeout(12000)])
      const before = observed ?? await readMedia(client, projectId, signal)
      const after = change(before)
      const { error } = await client.rpc('save_project_media', {
        target_project: projectId,
        expected_gallery: before.gallery.map(asset => asset.id),
        gallery: after.gallery.map(asset => asset.id),
        expected_cover: before.cover?.id,
        cover: after.cover?.id,
      }).abortSignal(signal)
      if (controller?.signal.aborted) return
      if (error?.code === '40001') {
        setMedia(await readMedia(client, projectId, signal).catch(() => before))
        throw new Error('Project media changed in another session. Review the refreshed gallery and try again.')
      }
      if (error) throw new Error('Could not save project media. Try again.')
      setMedia(after)
    })
    serial.current = task.catch(() => {})
    return task.finally(() => { if (!controller?.signal.aborted) setWaiting(count => count - 1) })
  }

  function edit(change: (current: ProjectMedia) => ProjectMedia) {
    if (busy || !media) return
    void save(change, media).catch(error => setMessage(error instanceof Error ? error.message : 'Could not save project media.'))
  }

  function append(current: ProjectMedia, assets: Asset[]) {
    const linked = new Set(current.gallery.map(asset => asset.id))
    return { ...current, gallery: [...current.gallery, ...assets.filter(asset => !linked.has(asset.id))] }
  }

  function reorder(id: string, target: number) {
    edit(current => {
      const gallery = [...current.gallery]
      const from = gallery.findIndex(asset => asset.id === id)
      if (from < 0 || target < 0 || target >= gallery.length || from === target) return current
      const [asset] = gallery.splice(from, 1)
      gallery.splice(target, 0, asset)
      return { ...current, gallery }
    })
  }

  function previewButton(asset: Asset) {
    return <button className="picker-asset" type="button" onClick={() => setPreview(asset)} aria-label={`Preview ${filename(asset)}`}>
      <AssetPreview client={client} asset={asset} />
      <span title={filename(asset)}>{filename(asset)}</span>
    </button>
  }

  return <Card className="project-media-panel">
    <CardContent>
      <section aria-label="Project media">
        <h2>Project media</h2>
        <p className="muted">Media changes save immediately. Removing media from this project keeps it in the Media Library.</p>
        {published && <p className="editor-feedback">Changes to this cover and gallery affect publicly accessible content.</p>}
        {busy && <p role="status">Saving project media…</p>}
        {message && <p role="alert" className="form-error">{message}</p>}
        {loadFailed ? <div role="alert"><p>Could not load project media.</p>
          <Button variant="outline" onClick={() => { setLoadFailed(false); setReload(value => value + 1) }}>Retry media</Button></div> :
          !media ? <p role="status" className="muted">Loading project media…</p> : <>
            <div className="project-results gallery-group">
              <div className="editor-section-heading"><h3>Cover image</h3>
                <div className="editor-actions">
                  <Button variant="outline" disabled={busy} onClick={() => setPicker('cover')}>Choose cover image</Button>
                  {media.cover && <Button variant="ghost" disabled={busy} onClick={() => edit(current => ({ ...current, cover: null }))}>Clear cover</Button>}
                </div>
              </div>
              {media.cover ? <ul className="project-grid" aria-label="Current cover"><li>{previewButton(media.cover)}</li></ul> :
                <p className="muted"><Image size={16} aria-hidden="true" className="inline" /> No cover image</p>}
            </div>
            <div className="project-results gallery-group">
              <div className="editor-section-heading"><h3>Gallery</h3>
                <Button variant="outline" disabled={busy} onClick={() => setPicker('gallery')}>Select from Media Library</Button>
              </div>
              {media.gallery.length ? <ol className="project-grid" aria-label="Project gallery">
                {media.gallery.map((asset, index) => <li key={asset.id} className="gallery-tile"
                  draggable={!busy} onDragStart={event => {
                    drag.current = asset.id
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('text/plain', filename(asset))
                  }} onDragEnd={() => { drag.current = null }} onDragOver={event => { if (drag.current) event.preventDefault() }}
                  onDrop={event => {
                    event.preventDefault()
                    if (drag.current) reorder(drag.current, index)
                    drag.current = null
                  }}>
                  {previewButton(asset)}
                  <div className="gallery-tile-actions">
                    <Button size="icon" variant="outline" disabled={busy || index === 0} aria-label={`Move ${filename(asset)} earlier`} onClick={() => reorder(asset.id, index - 1)}><ArrowUp /></Button>
                    <Button size="icon" variant="outline" disabled={busy || index === media.gallery.length - 1} aria-label={`Move ${filename(asset)} later`} onClick={() => reorder(asset.id, index + 1)}><ArrowDown /></Button>
                    {asset.media_type === 'image' && (media.cover?.id === asset.id ? <span className="muted">Cover image</span> :
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => edit(current => ({ ...current, cover: asset }))}>Set as cover</Button>)}
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => edit(current => ({
                      cover: current.cover?.id === asset.id ? null : current.cover,
                      gallery: current.gallery.filter(item => item.id !== asset.id),
                    }))}>Remove from project</Button>
                  </div>
                </li>)}
              </ol> : <p className="muted">No gallery media yet.</p>}
            </div>
            {picker && <MediaPicker client={client} cover={picker === 'cover'} associated={new Set(media.gallery.map(asset => asset.id))}
              currentCover={media.cover?.id} onClose={() => setPicker(null)} onSelect={assets => save(
                current => picker === 'cover' ? { ...current, cover: assets[0] } : append(current, assets),
                picker === 'cover' ? media : undefined,
              )} />}
          </>}
        <UploadQueue client={client} onActivityChange={setUploadActive} attach={asset => save(current => append(current, [asset]))} />
        {preview && <Sheet open onOpenChange={open => { if (!open) setPreview(null) }}>
          <SheetContent side="right" className="media-details">
            <header><SheetTitle>{filename(preview)}</SheetTitle><SheetDescription>Media preview</SheetDescription></header>
            {preview.media_type === 'external_video' && preview.provider === 'youtube' && preview.external_id
              ? <a className="text-link" href={`https://www.youtube.com/watch?v=${encodeURIComponent(preview.external_id)}`} target="_blank" rel="noreferrer">Watch on YouTube</a>
              : <AssetPreview client={client} asset={preview} detail />}
          </SheetContent>
        </Sheet>}
      </section>
    </CardContent>
  </Card>
}
