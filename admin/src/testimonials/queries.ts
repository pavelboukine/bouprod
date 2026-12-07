import type { AdminClient } from '@/lib/supabase'
import type { Tables } from '@/lib/database.types'
import { readAll } from '@/lib/read-all'
import { pageSize, searchOperand, readProjectSelectOptions } from '@/pages/project-queries'

export type Testimonial = Tables<'testimonials'>
export const placements = { weddings: 'Weddings', production: 'Production', general: 'General' } as const
export function placementLabel(value: string) {
  return placements[value as keyof typeof placements] ?? value
}

export type TestimonialFilters = { search: string; status: string; placement: string; featured: string; page: number }

export async function readTestimonials(client: AdminClient, filters: TestimonialFilters, scope: {
  project: string | null; organization: string | null
}, signal: AbortSignal) {
  const query = client.from('testimonials').select('id,display_name,quote_en,quote_fr,original_language,status,placement,is_featured', { count: 'exact' })
  if (scope.project) query.eq('project_id', scope.project)
  if (scope.organization) query.eq('organization_id', scope.organization)
  if (filters.search) {
    const operand = searchOperand(filters.search)
    query.or(`display_name.imatch.${operand},quote_en.imatch.${operand},quote_fr.imatch.${operand}`)
  }
  if (filters.status) query.eq('status', filters.status)
  if (filters.placement) query.eq('placement', filters.placement)
  if (filters.featured) query.eq('is_featured', filters.featured === 'yes')
  const start = filters.page * pageSize
  const response = await query.order('display_order').order('id').range(start, start + pageSize - 1).abortSignal(signal)
  if (response.status === 416 && filters.page) return { rows: [], count: 0, publicIds: new Set<string>() }
  if (response.error || response.count === null) throw new Error('Testimonials unavailable')
  const ids = response.data.filter(row => row.status === 'published').map(row => row.id)
  const visible = ids.length ? await client.from('public_testimonials').select('id').in('id', ids).abortSignal(signal) : null
  if (visible?.error) throw new Error('Testimonial visibility unavailable')
  return { rows: response.data, count: response.count, publicIds: new Set(visible?.data.map(row => row.id)) }
}

export function readTestimonialOrder(client: AdminClient, signal: AbortSignal) {
  return readAll((start, end) => client.from('testimonials')
    .select('id,display_name,placement,status,is_featured').order('display_order').order('id').range(start, end).abortSignal(signal))
}

export function readTestimonialAssociations(client: AdminClient, signal: AbortSignal) {
  return Promise.all([
    readProjectSelectOptions(client, signal),
    readAll((start, end) => client.from('organizations').select('id,name')
      .order('name').order('id').range(start, end).abortSignal(signal)),
  ])
}
