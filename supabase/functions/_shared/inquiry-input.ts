export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const requestUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const inquiryTypes = ['production', 'wedding', 'general']
const languages = ['en', 'fr']
const sources = ['contact', 'production', 'weddings', 'project', 'capability']
const textFields = {
  first_name: 80, last_name: 80, email: 254, phone: 40, message: 5000,
  organization: 160, event_type: 120, venue: 250, partner_name: 160,
}
const requiredText = new Set(['first_name', 'last_name', 'email', 'message'])
const extraFields = ['inquiry_type', 'language', 'source', 'event_date', 'attendance', 'project_id',
  'capability_id', 'selected_capability_ids', 'website', 'challenge_token']
const acceptedFields = new Set([...Object.keys(textFields), ...extraFields])
const controls = /[\p{Cc}\p{Cs}]/u

export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function emailAddress(value: string) {
  if (value.length > 254 || /[\s\p{Cc}\p{Cs}]/u.test(value)) return null
  const parts = value.split('@')
  if (parts.length !== 2) return null
  const [local, domain] = parts
  if (!local || local.length > 64 || !/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local)
    || local.startsWith('.') || local.endsWith('.') || local.includes('..') || !/^[\p{L}\p{M}\p{N}.-]+$/u.test(domain)) return null
  let hostname: string
  try { hostname = new URL('https://' + domain).hostname } catch { return null }
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(hostname)) return null
  const result = local + '@' + hostname
  return result.length <= 254 ? result : null
}

function normalizeText(value: unknown, limit: number, multiline: boolean) {
  if (typeof value !== 'string') return null
  const result = multiline ? value.replaceAll(/\r\n?/g, '\n') : value.trim()
  const inspect = multiline ? result.replaceAll(/[\n\t]/g, '') : value
  if ([...result].length > limit || controls.test(inspect)) return null
  return result
}

export function validateInquiry(input: unknown) {
  if (!object(input)) return { fields: { body: 'invalid' } }
  const fields: Record<string, 'required' | 'invalid' | 'unexpected'> = {}
  const value: Record<string, string | number | string[] | null> = {}
  if (Object.keys(input).some(key => !acceptedFields.has(key))) fields.body = 'unexpected'
  for (const [field, limit] of Object.entries(textFields)) {
    const raw = input[field]
    if (raw === undefined) {
      if (requiredText.has(field)) fields[field] = 'required'
      continue
    }
    const normalized = normalizeText(raw, limit, field === 'message')
    if (normalized === null) fields[field] = 'invalid'
    else if (!normalized.trim()) {
      if (requiredText.has(field)) fields[field] = 'required'
    } else value[field] = normalized
  }

  if (typeof value.email === 'string') {
    const normalized = emailAddress(value.email)
    if (normalized) value.email = normalized
    else fields.email = 'invalid'
  }
  if (typeof value.phone === 'string'
    && (!/^[+\p{Nd}(). /#-]+(?:(?:ext\.?|x|poste) *\p{Nd}+)?$/iu.test(value.phone)
      || (value.phone.match(/\p{Nd}/gu)?.length ?? 0) < 3)) fields.phone = 'invalid'

  for (const [field, options] of [['inquiry_type', inquiryTypes], ['language', languages], ['source', sources]] as const) {
    const raw = input[field]
    if (raw === undefined) {
      if (field !== 'source') fields[field] = 'required'
    } else if (typeof raw !== 'string' || !options.includes(raw)) fields[field] = 'invalid'
    else value[field] = raw
  }
  for (const field of ['project_id', 'capability_id']) {
    const raw = input[field]
    if (raw === undefined) continue
    if (typeof raw !== 'string' || !uuid.test(raw)) fields[field] = 'invalid'
    else value[field] = raw.toLowerCase()
  }
  const selected = input.selected_capability_ids
  if (selected === undefined) value.selected_capability_ids = []
  else if (!Array.isArray(selected) || selected.length > 12 || selected.some(id => typeof id !== 'string' || !uuid.test(id))) {
    fields.selected_capability_ids = 'invalid'
  } else {
    const ids = selected.map((id: string) => id.toLowerCase())
    if (new Set(ids).size !== ids.length) fields.selected_capability_ids = 'invalid'
    else value.selected_capability_ids = ids
  }
  const date = input.event_date
  if (date !== undefined) {
    if (typeof date !== 'string' || !/^(19|20|21)\d\d-\d\d-\d\d$/.test(date)) fields.event_date = 'invalid'
    else {
      const parsed = new Date(date + 'T00:00:00Z')
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) fields.event_date = 'invalid'
      else value.event_date = date
    }
  }
  const attendance = input.attendance
  if (attendance !== undefined) {
    if (typeof attendance !== 'number' || !Number.isInteger(attendance) || attendance < 1 || attendance > 1_000_000) fields.attendance = 'invalid'
    else value.attendance = attendance
  }

  const website = input.website === undefined ? '' : normalizeText(input.website, 200, false)
  const token = input.challenge_token === undefined ? '' : normalizeText(input.challenge_token, 2048, false)
  if (website === null) fields.website = 'invalid'
  if (token === null) fields.challenge_token = 'invalid'
  if (Object.keys(fields).length || typeof value.email !== 'string') return { fields }
  return { value, email: value.email, trapped: Boolean(website), token: token ?? '' }
}
