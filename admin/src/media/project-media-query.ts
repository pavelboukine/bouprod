import type { Tables } from '@/lib/database.types'
import type { AdminClient } from '@/lib/supabase'

type Asset = Tables<'media_assets'>
export type ProjectMedia = { cover: Asset | null; gallery: Asset[] }

export async function readProjectMedia(client: AdminClient, projectId: string, signal: AbortSignal) {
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
