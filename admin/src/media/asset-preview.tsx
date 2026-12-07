import { useEffect, useRef, useState } from 'react'
import { FileVideo, Image } from 'lucide-react'
import type { Tables } from '@/lib/database.types'
import { getMediaUrl } from '@/lib/media-delivery'
import type { AdminClient } from '@/lib/supabase'

type Asset = Pick<Tables<'media_assets'>, 'media_type' | 'storage_bucket' | 'object_path' | 'thumbnail_object_path' | 'alt_text_en'> & Partial<Pick<Tables<'media_assets'>, 'alt_text_fr'>>

export function AssetPreview({ client, asset, detail = false, thumbnailOnly = false, lazyDetail = false, language = 'en' }: { client: AdminClient; asset: Asset; detail?: boolean; thumbnailOnly?: boolean; lazyDetail?: boolean; language?: 'en' | 'fr' }) {
  const root = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(detail && !lazyDetail)
  const [attempt, setAttempt] = useState(0)
  const [signed, setSigned] = useState<{ url: string; expiresAt: number; attempt: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const videoPosition = useRef<{ time: number; resume: boolean } | null>(null)
  const retried = useRef(false)
  const renewing = useRef(false)
  const image = asset.media_type === 'image'
  const video = detail && asset.media_type === 'video'
  const path = thumbnailOnly ? asset.thumbnail_object_path :
    image && !detail ? asset.thumbnail_object_path ?? asset.object_path : asset.object_path
  const bucket = asset.storage_bucket

  useEffect(() => {
    if (visible || (!image && !video) || !root.current) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    }, { rootMargin: '120px' })
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [visible, image, video])

  useEffect(() => {
    if (!visible || !path || (!image && !video)) return
    let active = true
    void getMediaUrl(client, { storage_bucket: bucket, object_path: path }).then(
      value => { if (active) { renewing.current = false; setSigned({ ...value, attempt }); setFailed(false) } },
      () => { if (active) { renewing.current = false; setSigned(null); setFailed(true) } },
    )
    return () => { active = false }
  }, [client, visible, path, bucket, image, video, attempt])

  function renew(player?: HTMLVideoElement, onlyIfExpired = false) {
    if (renewing.current) return
    if (player && onlyIfExpired && (!signed || Date.now() < signed.expiresAt - 3000)) return
    if (!onlyIfExpired && retried.current) { setFailed(true); return }
    retried.current = !onlyIfExpired
    renewing.current = true
    if (player) videoPosition.current = { time: player.currentTime, resume: !player.paused }
    setAttempt(value => value + 1)
  }

  return (
    <div ref={root} className={detail ? 'media-preview detail' : 'project-cover media-preview'}>
      {image && signed && !failed ? (
        <img key={signed.attempt} src={signed.url} alt={detail ? asset[`alt_text_${language}`] ?? '' : ''} loading={detail && !lazyDetail ? 'eager' : 'lazy'}
          onError={() => renew()} onLoad={() => { retried.current = false }} />
      ) : video && signed && !failed ? (
        <video src={signed.url} controls preload="metadata" aria-label="Video preview"
          onError={event => renew(event.currentTarget)}
          onPlay={event => renew(event.currentTarget, true)}
          onSeeking={event => renew(event.currentTarget, true)}
          onLoadedMetadata={event => {
            retried.current = false
            const position = videoPosition.current
            videoPosition.current = null
            if (!position) return
            const player = event.currentTarget
            player.currentTime = Math.min(position.time, player.duration || position.time)
            if (position.resume) void player.play().catch(() => {})
          }} />
      ) : (
        <div className="media-preview-placeholder">
          {image ? <Image aria-hidden="true" /> : <FileVideo aria-hidden="true" />}
          {detail && <span>{failed ? 'Preview unavailable' : path ? visible ? 'Loading preview…' : 'Preview' : 'No stored preview'}</span>}
        </div>
      )}
    </div>
  )
}
