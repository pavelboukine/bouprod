import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import type { Tables } from '@/lib/database.types'
import type { AdminClient } from '@/lib/supabase'
import { AssetPreview } from './asset-preview'

type Asset = Tables<'media_assets'>
export function fileSize(bytes: number | null) {
  if (bytes === null) return 'Unknown'
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GiB`
  if (bytes < 1024) return `${bytes} B`
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

export function MediaDetails({ client, asset, onClose, onSaved }: {
  client: AdminClient; asset: Asset; onClose: () => void; onSaved: (asset: Asset) => void
}) {
  const [record, setRecord] = useState(asset)
  const [altEn, setAltEn] = useState(asset.alt_text_en ?? '')
  const [altFr, setAltFr] = useState(asset.alt_text_fr ?? '')
  const [credits, setCredits] = useState(asset.credits ?? '')
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>()
  const [saving, setSaving] = useState(false)
  const [references, setReferences] = useState<number | 'error' | null>(null)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    void client.from('project_media').select('project_id', { count: 'exact', head: true })
      .eq('media_asset_id', asset.id).abortSignal(signal).then(result => {
        if (!controller.signal.aborted) setReferences(result.error ? 'error' : result.count ?? 'error')
      })
    return () => controller.abort()
  }, [client, asset.id, retry])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setFeedback(undefined)
    try {
      const { data, error } = await client.from('media_assets').update({
        alt_text_en: altEn.trim() || null, alt_text_fr: altFr.trim() || null, credits: credits.trim() || null,
      }).eq('id', asset.id).eq('updated_at', record.updated_at).select().maybeSingle()
      if (error || !data) {
        setFeedback({ error: true, text: error ? 'Could not save metadata. Try again.' : 'The asset changed or is unavailable. Copy your edits before reopening it.' })
        return
      }
      setRecord(data)
      onSaved(data)
      setFeedback({ error: false, text: 'Metadata saved.' })
    } catch {
      setFeedback({ error: true, text: 'Could not save metadata. Try again.' })
    } finally {
      setSaving(false)
    }
  }

  return <Sheet open onOpenChange={open => { if (!open && !saving) onClose() }}>
    <SheetContent className="media-details" side="right">
      <header>
        <SheetTitle>{asset.original_filename || 'Media asset'}</SheetTitle>
        <SheetDescription>Preview and edit asset details.</SheetDescription>
      </header>
      <AssetPreview client={client} asset={record} detail />
      <dl className="media-facts">
        <dt>Type</dt><dd>{asset.media_type === 'external_video' ? 'External video' : asset.media_type}</dd>
        <dt>Stored size</dt><dd>{fileSize(asset.file_size_bytes === null ? null : asset.file_size_bytes + (asset.thumbnail_size_bytes ?? 0))}</dd>
        <dt>Dimensions</dt><dd>{asset.width && asset.height ? `${asset.width} × ${asset.height}` : 'Unknown'}</dd>
        <dt>Duration</dt><dd>{asset.duration_seconds === null ? 'Unknown' : `${asset.duration_seconds} seconds`}</dd>
        <dt>Added</dt><dd>{new Date(asset.created_at).toLocaleDateString('en-CA', { dateStyle: 'medium' })}</dd>
        <dt>Project links</dt><dd>{references === 'error' ? <Button variant="outline" size="sm" onClick={() => { setReferences(null); setRetry(value => value + 1) }}>Retry lookup</Button> : references ?? 'Loading…'}</dd>
      </dl>
      <form className="media-metadata" onSubmit={save}>
        <label className="field"><span id="media-alt-en">English alternative text</span><textarea aria-labelledby="media-alt-en" maxLength={500} value={altEn} onChange={event => setAltEn(event.target.value)} rows={2} /></label>
        <label className="field"><span id="media-alt-fr">French alternative text</span><textarea aria-labelledby="media-alt-fr" maxLength={500} value={altFr} onChange={event => setAltFr(event.target.value)} rows={2} /></label>
        <label className="field"><span id="media-credit">Media credit</span><input aria-labelledby="media-credit" maxLength={300} value={credits} onChange={event => setCredits(event.target.value)} /></label>
        {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'form-error' : undefined}>{feedback.text}</p>}
        <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save metadata'}</Button>
      </form>
    </SheetContent>
  </Sheet>
}
