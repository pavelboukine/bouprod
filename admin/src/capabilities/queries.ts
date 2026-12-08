import type { QueryData } from '@supabase/supabase-js'
import type { AdminClient } from '@/lib/supabase'
import { readAll } from '@/lib/read-all'
import { pageSize, projectCover, searchOperand } from '@/pages/project-queries'

export const placementLabels = { production: 'Production', weddings: 'Weddings', both: 'Both' } as const
export function placementLabel(value: string) {
  return placementLabels[value as keyof typeof placementLabels] ?? value
}

export const capabilitySelection = '*,cover:media_assets!capabilities_cover_asset_id_fkey(id,media_type,storage_bucket,object_path,thumbnail_object_path,alt_text_en,alt_text_fr)'
export function capabilityQuery(client: AdminClient) {
  return client.from('capabilities').select(capabilitySelection, { count: 'exact' })
}

export type Capability = QueryData<ReturnType<typeof capabilityQuery>>[number]

export async function readCapabilities(client: AdminClient, filters: {
  search: string; status: string; placement: string; page: number
}, signal: AbortSignal) {
  const query = capabilityQuery(client)
  if (filters.search) {
    const operand = searchOperand(filters.search)
    query.or(`title_en.imatch.${operand},title_fr.imatch.${operand}`)
  }
  if (filters.status) query.eq('status', filters.status)
  if (filters.placement === 'both') query.eq('placement', 'both')
  else if (filters.placement) query.in('placement', [filters.placement, 'both'])
  const start = filters.page * pageSize
  const response = await query.order('display_order').order('id').range(start, start + pageSize - 1).abortSignal(signal)
  if (response.status === 416 && filters.page) return { rows: [], count: 0 }
  if (response.error || response.count === null) throw new Error('Capabilities unavailable')
  return { rows: response.data, count: response.count }
}

export function readCapabilityOrder(client: AdminClient, signal: AbortSignal) {
  return readAll((start, end) => client.from('capabilities').select('id,title_en,title_fr,placement,status')
    .order('display_order').order('id').range(start, end).abortSignal(signal))
}

function relatedProjectQuery(client: AdminClient, capability: string) {
  return client.from('capability_projects').select(
    `projects(id,title_en,title_fr,status,event_series_id,event_series(status),${projectCover})`,
  ).eq('capability_id', capability).eq('projects.cover.placement', 'cover')
}

export type RelatedProject = NonNullable<QueryData<ReturnType<typeof relatedProjectQuery>>[number]['projects']>

export async function readRelatedProjects(client: AdminClient, capability: string, signal: AbortSignal) {
  const rows = await readAll((start, end) => relatedProjectQuery(client, capability).order('display_order').order('project_id')
    .range(start, end).abortSignal(signal))
  return rows.flatMap(row => row.projects ? [row.projects] : [])
}

export function projectName(project: RelatedProject) {
  return project.title_en?.trim() || project.title_fr?.trim() || 'Untitled project'
}
