import type { AdminClient } from '@/lib/supabase'

export const mediaPageSize = 12

export function mediaPageQuery(client: AdminClient, query: { search: string; kind: string; sort: string; page: number }) {
  const request = client.from('media_assets').select('*', { count: 'exact' })
  if (query.search) request.filter('original_filename', 'imatch', query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (query.kind === 'videos') request.in('media_type', ['video', 'external_video'])
  else if (query.kind) request.eq('media_type', query.kind)
  if (query.sort === 'filename') request.order('original_filename', { nullsFirst: false })
  else request.order('created_at', { ascending: query.sort === 'oldest' })
  const first = query.page * mediaPageSize
  return request.order('id').range(first, first + mediaPageSize - 1)
}
