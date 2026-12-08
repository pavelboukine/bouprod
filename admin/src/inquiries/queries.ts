import type { Json } from '@/lib/database.types'
import type { AdminClient } from '@/lib/supabase'
import { pageSize, searchOperand } from '@/pages/project-queries'

export const inquiryTypes = { production: 'Production', wedding: 'Wedding', general: 'General' } as const
export const inquiryStatuses = { new: 'New', in_progress: 'In progress', closed: 'Closed', spam: 'Spam' } as const
export const inquirySources = { contact: 'Contact', production: 'Production', weddings: 'Weddings', project: 'Project', capability: 'Capability' } as const
export const inboxFilters = { search: '', type: '', status: '', page: 0 }
export const notificationFields = 'inquiry_id,status,attempts,created_at,last_attempt_at,sent_at,last_error'
export const inquiryId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

export function label(values: Record<string, string>, key: string) {
  return values[key] ?? key
}

export function received(value: string) {
  return new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

export function contextTitle(value: Json, language: string) {
  if (!value || Array.isArray(value) || typeof value !== 'object') return null
  const title = language === 'fr' ? value.title_fr : value.title_en
  return typeof title === 'string' && title.trim() ? title : null
}

export async function readInbox(client: AdminClient, filters: typeof inboxFilters, signal: AbortSignal) {
  const query = client.from('inquiries').select(
    'id,first_name,last_name,email,inquiry_type,organization,event_type,created_at,status', { count: 'exact' },
  )
  if (filters.type) query.eq('inquiry_type', filters.type)
  if (filters.status) query.eq('status', filters.status)
  for (const term of filters.search.split(/\s+/).filter(Boolean).slice(0, 8)) {
    const operand = searchOperand(term)
    query.or(['first_name', 'last_name', 'email', 'organization', 'event_type', 'venue', 'message']
      .map(field => `${field}.imatch.${operand}`).join(','))
  }
  const start = filters.page * pageSize
  const response = await query.order('created_at', { ascending: false }).order('id', { ascending: false })
    .range(start, start + pageSize - 1).abortSignal(signal)
  if (response.status === 416 && filters.page) return { rows: [], count: 0 }
  if (response.error || response.count === null) throw new Error('Inbox unavailable')
  return { rows: response.data, count: response.count }
}

export async function readNotification(client: AdminClient, id: string, signal: AbortSignal) {
  const response = await client.from('inquiry_notifications').select(notificationFields).eq('inquiry_id', id).abortSignal(signal).maybeSingle()
  if (response.error) throw new Error('Notification unavailable')
  return response.data
}

export async function readInquiry(client: AdminClient, id: string, signal: AbortSignal) {
  const [inquiry, notification] = await Promise.all([
    client.from('inquiries').select('*').eq('id', id).abortSignal(signal).maybeSingle(),
    readNotification(client, id, signal).catch(() => 'error' as const),
  ])
  if (inquiry.error) throw new Error('Inquiry unavailable')
  return inquiry.data ? { inquiry: inquiry.data, notification } : null
}
