import type { QueryData } from '@supabase/supabase-js'
import { readAll } from '@/lib/read-all'
import { projectIsPublic } from '@/lib/publication'
import type { AdminClient } from '@/lib/supabase'
import { pageSize, searchOperand } from '@/pages/project-queries'

export const djSetSelection = '*,projects(status,event_series_id,event_series(status)),thumbnail:media_assets!dj_sets_thumbnail_asset_id_fkey(id,media_type,storage_bucket,object_path,thumbnail_object_path,alt_text_en)'

export function djSetQuery(client: AdminClient) {
  return client.from('dj_sets').select(djSetSelection, { count: 'exact' })
}

export type DJSet = QueryData<ReturnType<typeof djSetQuery>>[number]

export function djSetIsPublic(set: Pick<DJSet, 'status' | 'project_id' | 'projects'>) {
  return set.status === 'published' && (!set.project_id || Boolean(set.projects &&
    projectIsPublic(set.projects.status, set.projects.event_series_id, set.projects.event_series?.status)))
}

export async function readDJSets(client: AdminClient, filters: { search: string; status: string; featured: string; page: number },
  project: string | null, signal: AbortSignal) {
  const query = djSetQuery(client)
  if (project) query.eq('project_id', project)
  if (filters.search) {
    const operand = searchOperand(filters.search)
    query.or(['title', 'artist_name', 'genre'].map(column => column + '.imatch.' + operand).join(','))
  }
  if (filters.status) query.eq('status', filters.status)
  if (filters.featured) query.eq('is_featured', filters.featured === 'yes')
  const start = filters.page * pageSize
  const response = await query.order('display_order').order('id').range(start, start + pageSize - 1).abortSignal(signal)
  if (response.status === 416 && filters.page) return { rows: [], count: 0 }
  if (response.error || response.count === null) throw new Error('DJ sets unavailable')
  return { rows: response.data, count: response.count }
}

export function readDJSetOrder(client: AdminClient, signal: AbortSignal) {
  return readAll((start, end) => client.from('dj_sets').select('id,title,artist_name,is_featured,status')
    .order('display_order').order('id').range(start, end).abortSignal(signal))
}
