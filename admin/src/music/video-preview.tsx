import { useState } from 'react'
import { ExternalLink, Film, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AssetPreview } from '@/media/asset-preview'
import type { AdminClient } from '@/lib/supabase'
import type { DJSet } from './queries'
import { youtubeUrls } from './youtube'

function YouTubeThumbnail({ url }: { url?: string }) {
  const [failed, setFailed] = useState(false)
  return <div className="project-cover music-thumbnail">
    {url && !failed ? <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)}
      onLoad={event => { if (event.currentTarget.naturalWidth < 240) setFailed(true) }} /> :
      <Film size={24} aria-hidden />}
  </div>
}

type Thumbnail = DJSet['thumbnail']

export function SetThumbnail({ client, thumbnail, videoId }: { client: AdminClient; thumbnail: Thumbnail; videoId: string | null }) {
  if (thumbnail) return <div className="music-thumbnail"><AssetPreview key={thumbnail.id} client={client} asset={thumbnail} /></div>
  const url = videoId && youtubeUrls(videoId)
  return <YouTubeThumbnail key={videoId ?? 'empty'} url={url ? url.thumbnail : undefined} />
}

export function VideoPreview({ videoId, title, client, thumbnail }: {
  videoId: string; title: string; client: AdminClient; thumbnail: Thumbnail
}) {
  const [playing, setPlaying] = useState(false)
  const urls = youtubeUrls(videoId)
  if (!urls) return null

  return <section className="music-video-preview" aria-label="Video preview">
    {playing ? <iframe src={urls.embed} title={title ? `YouTube preview for ${title}` : 'YouTube video preview'}
      referrerPolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen /> :
      <div className="music-preview-poster">
        <SetThumbnail client={client} videoId={videoId} thumbnail={thumbnail} />
        <Button type="button" onClick={() => setPlaying(true)}><Play /> Load video preview</Button>
      </div>}
    <p className="muted relationship-help">Playback depends on YouTube availability and the video’s embed settings.</p>
    <a href={urls.watch} target="_blank" rel="noopener noreferrer" className="text-link music-external-link">Watch on YouTube <ExternalLink size={14} aria-hidden /></a>
  </section>
}
