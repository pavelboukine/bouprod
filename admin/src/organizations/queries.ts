import type { QueryData } from '@supabase/supabase-js'
import type { AdminClient } from '@/lib/supabase'
import { searchOperand } from '@/pages/project-queries'

export const organizationLogo = 'logo:media_assets!organizations_logo_asset_id_fkey(id,media_type,storage_bucket,object_path,thumbnail_object_path,alt_text_en,alt_text_fr)'
export const organizationPageSize = 12

export const relationships = {
  client: 'Client',
  sponsor: 'Sponsor',
  production_partner: 'Production partner',
  creative_collaborator: 'Creative collaborator',
  venue_partner: 'Venue partner',
} as const

export function organizationQuery(client: AdminClient) {
  return client.from('organizations').select(`*,${organizationLogo},project_organizations(count)`, { count: 'exact' })
}

export type Organization = QueryData<ReturnType<typeof organizationQuery>>[number]
export type OrganizationLogo = NonNullable<Organization['logo']>

export async function searchOrganizations(client: AdminClient, options: {
  search: string; status?: string; page: number; unfeatured?: boolean
}, signal: AbortSignal) {
  const query = organizationQuery(client)
  if (options.search) query.or('name.imatch.' + searchOperand(options.search))
  if (options.status) query.eq('status', options.status)
  if (options.unfeatured) query.eq('is_featured', false)
  const start = options.page * organizationPageSize
  const result = await query.order('name').order('id').range(start, start + organizationPageSize - 1).abortSignal(signal)
  if (result.status === 416 && options.page) return { rows: [], count: 0 }
  if (result.error || result.count === null) throw new Error('Organizations unavailable')
  return { rows: result.data, count: result.count }
}

export async function readFeaturedOrganizations(client: AdminClient, signal: AbortSignal) {
  const rows: Organization[] = []
  const batch = 200
  for (let offset = 0; ; offset += batch) {
    const result = await organizationQuery(client).eq('is_featured', true)
      .order('featured_order', { nullsFirst: false }).order('name').order('id')
      .range(offset, offset + batch - 1).abortSignal(signal)
    if (offset && result.status === 416) return rows
    if (result.error || result.count === null) throw new Error('Featured organizations unavailable')
    rows.push(...result.data)
    if (rows.length >= result.count || result.data.length < batch) return rows
  }
}

export async function readProjectOrganizations(client: AdminClient, projectId: string, signal: AbortSignal) {
  const rows = []
  const batch = 200
  for (let offset = 0; ; offset += batch) {
    const result = await client.from('project_organizations').select('organization_id,relationship,organizations(id,name,status)')
      .eq('project_id', projectId).order('display_order').order('organization_id')
      .range(offset, offset + batch - 1).abortSignal(signal)
    if (offset && result.status === 416) return rows
    if (result.error || result.data.some(link => !link.organizations)) throw new Error('Project organizations unavailable')
    rows.push(...result.data)
    if (result.data.length < batch) return rows
  }
}

export type ProjectOrganization = Awaited<ReturnType<typeof readProjectOrganizations>>[number]
