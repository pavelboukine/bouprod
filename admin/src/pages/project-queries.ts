import type { QueryData } from '@supabase/supabase-js'
import { readAll } from '@/lib/read-all'
import type { AdminClient } from '@/lib/supabase'
import { publicationStatuses } from '@/lib/publication'

export const projectCover = 'cover:project_media(media_assets(id,media_type,storage_bucket,object_path,thumbnail_object_path,alt_text_en))'
export const pageSize = 12
export { publicationStatuses as statuses }
export const initialFilters = { search: '', status: '', category: '', series: '', featured: '', sort: 'updated', page: 0 }

export function projectQuery(client: AdminClient) {
  return client.from('projects').select(
    `id,title_en,title_fr,event_date,venue,status,is_featured,featured_order,display_order,slug,event_series_id,updated_at,categories(name_en,name_fr),event_series(slug,title_en,title_fr,status),${projectCover}`,
    { count: 'exact' },
  ).eq('cover.placement', 'cover')
}

export type Project = QueryData<ReturnType<typeof projectQuery>>[number]

export function searchOperand(value: string) {
  // Quote the PostgREST operand after escaping PostgreSQL regex metacharacters.
  return JSON.stringify(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
}

export async function fetchProjects(client: AdminClient, filters: typeof initialFilters, signal: AbortSignal) {
  const query = projectQuery(client)
  if (filters.search) {
    const operand = searchOperand(filters.search)
    query.or(['title_en', 'title_fr', 'venue'].map(column => column + '.imatch.' + operand).join(','))
  }
  if (filters.status) query.eq('status', filters.status)
  if (filters.category) query.eq('category_id', filters.category)
  if (filters.series) query.eq('event_series_id', filters.series)
  if (filters.featured) query.eq('is_featured', filters.featured === 'yes')
  if (filters.sort === 'title') {
    query.order('title_en', { nullsFirst: false }).order('title_fr', { nullsFirst: false })
  } else if (filters.sort === 'oldest' || filters.sort === 'newest') {
    query.order('event_date', { ascending: filters.sort === 'oldest', nullsFirst: false })
  } else {
    query.order('updated_at', { ascending: false })
  }
  const start = filters.page * pageSize
  const result = await query.order('id').range(start, start + pageSize - 1).abortSignal(signal)
  if (result.status === 416 && filters.page > 0) return { rows: [], count: 0 }
  if (result.error || result.count === null) throw new Error('Projects unavailable')
  return { rows: result.data, count: result.count }
}

export async function fetchProjectRelationships(client: AdminClient, signal: AbortSignal) {
  const [categories, series] = await Promise.all([
    client.from('categories').select('id,name_en,name_fr').order('display_order').order('name_en').order('id').abortSignal(signal),
    client.from('event_series').select('id,slug,title_en,title_fr,status').order('display_order').order('slug').abortSignal(signal),
  ])
  if (categories.error || series.error) throw new Error('Project relationships unavailable')
  return { categories: categories.data, series: series.data }
}

export async function fetchProjectOptions(client: AdminClient, signal: AbortSignal) {
  const [relationships, ...totals] = await Promise.all([
    fetchProjectRelationships(client, signal),
    ...['', ...publicationStatuses].map(status => {
      const query = client.from('projects').select('id', { count: 'exact', head: true })
      return (status ? query.eq('status', status) : query).abortSignal(signal)
    }),
  ])
  const counts = totals.map(result => result.error ? null : result.count)
  if (!counts.every(count => count !== null)) throw new Error('Project totals unavailable')
  return { ...relationships, counts }
}


export function readProjectSelectOptions(client: AdminClient, signal: AbortSignal) {
  return readAll((start, end) => client.from('projects').select('id,title_en,title_fr,slug')
    .order('title_en').order('title_fr').order('id').range(start, end).abortSignal(signal))
}
