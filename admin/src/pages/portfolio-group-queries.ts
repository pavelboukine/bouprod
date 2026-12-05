import type { AdminClient } from '@/lib/supabase'
import { pageSize, searchOperand } from './project-queries'

export type GroupKind = 'category' | 'series'

export const groups = {
  category: { path: '/categories', title: 'Categories', name: 'category' },
  series: { path: '/event-series', title: 'Event series', name: 'event series' },
} as const

export async function fetchGroups(client: AdminClient, kind: GroupKind, filters: {
  search: string; status: string; page: number
}, signal: AbortSignal) {
  const start = filters.page * pageSize
  if (kind === 'category') {
    const result = await client.from('categories').select('id,name_en,name_fr,display_order,projects(count)', { count: 'exact' })
      .order('display_order').order('name_en').order('id').range(start, start + pageSize - 1).abortSignal(signal)
    if (result.status === 416 && filters.page) return { rows: [], count: 0 }
    if (result.error || result.count === null) throw new Error('Categories unavailable')
    return {
      count: result.count,
      rows: result.data.map(item => ({
        id: item.id, title: item.name_en, french: item.name_fr, order: item.display_order,
        projects: item.projects[0]?.count ?? 0, published: 0, status: '',
      })),
    }
  }
  const query = client.from('event_series')
    .select('id,title_en,title_fr,status,display_order,projects(count),published_projects:projects(count)', { count: 'exact' })
    .eq('published_projects.status', 'published')
  if (filters.status) query.eq('status', filters.status)
  if (filters.search) {
    const operand = searchOperand(filters.search)
    query.or(`title_en.imatch.${operand},title_fr.imatch.${operand}`)
  }
  const result = await query.order('display_order').order('title_en', { nullsFirst: false }).order('slug').order('id')
    .range(start, start + pageSize - 1).abortSignal(signal)
  if (result.status === 416 && filters.page) return { rows: [], count: 0 }
  if (result.error || result.count === null) throw new Error('Event series unavailable')
  return {
    count: result.count,
    rows: result.data.map(item => ({
      id: item.id, title: item.title_en || item.title_fr || 'Untitled event series', french: item.title_fr,
      order: item.display_order, projects: item.projects[0]?.count ?? 0,
      published: item.published_projects[0]?.count ?? 0, status: item.status,
    })),
  }
}

export async function countGroupProjects(client: AdminClient, kind: GroupKind, id: string, signal: AbortSignal) {
  const { count, error } = await client.from('projects').select('id', { count: 'exact', head: true })
    .eq(kind === 'category' ? 'category_id' : 'event_series_id', id).abortSignal(signal)
  if (error || count === null) throw new Error('Project count unavailable')
  return count
}
