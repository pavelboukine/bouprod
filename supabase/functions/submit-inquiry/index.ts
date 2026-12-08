import { failure, mode, preflight, productionOriginsConfigured, readJson, respond } from '../_shared/inquiry-http.ts'
import { object, requestUuid, validateInquiry } from '../_shared/inquiry-input.ts'
import { attemptDelivery } from '../_shared/inquiry-mail.ts'
import { rpc } from '../_shared/inquiry-store.ts'

const encoder = new TextEncoder()
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

async function fingerprints(secret: string, value: unknown, email: string) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  async function hash(input: string) {
    const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(input))
    return hex(new Uint8Array(signature))
  }
  return await Promise.all([hash('payload:' + JSON.stringify(value)), hash('email:' + email.toLowerCase())])
}

async function verifyChallenge(token: string, key: string, requestKey: string, expectedHosts: string[]) {
  if (!token) return false
  // Keep verification retries stable for one token while letting a refreshed challenge use a new key.
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(requestKey + ':' + token))).slice(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const value = hex(bytes)
  const retryKey = [value.slice(0, 8), value.slice(8, 12), value.slice(12, 16), value.slice(16, 20), value.slice(20)].join('-')
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ secret: key, response: token, idempotency_key: retryKey }),
    signal: AbortSignal.timeout(3500), redirect: 'error',
  })
  if (!response.ok) throw new Error('Challenge service unavailable')
  const result: unknown = await response.json()
  if (!object(result)) throw new Error('Challenge service unavailable')
  const codes = result['error-codes']
  if (Array.isArray(codes) && codes.some(code => ['internal-error', 'invalid-input-secret', 'missing-input-secret'].includes(code))) {
    throw new Error('Challenge service unavailable')
  }
  return result.success === true && result.action === 'inquiry' && typeof result.hostname === 'string' && expectedHosts.includes(result.hostname)
}

Deno.serve(async request => {
  const rejected = preflight(request)
  if (rejected) return rejected
  try {
    const secret = Deno.env.get('INQUIRY_HASH_SECRET')
    if (mode === 'disabled' || !secret || secret.length < 32) throw new Error('Submission is disabled')
    const tokenKey = Deno.env.get('INQUIRY_TURNSTILE_SECRET')
    const expectedHosts = (Deno.env.get('INQUIRY_TURNSTILE_HOSTNAMES') ?? '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean)
    if (mode === 'production' && (!tokenKey || !expectedHosts.length || !productionOriginsConfigured)) throw new Error('Submission is disabled')
    const requestKey = request.headers.get('Idempotency-Key')?.toLowerCase() ?? ''
    if (!requestUuid.test(requestKey)) {
      return respond(request, 400, { ok: false, code: 'invalid_fields', fields: { idempotency_key: 'invalid' } })
    }
    const payload = await readJson(request)
    const validated = validateInquiry(payload)
    if (!validated.value) return respond(request, 400, { ok: false, code: 'invalid_fields', fields: validated.fields })
    if (validated.trapped) return respond(request, 200, { ok: true })
    const [fingerprint, sender] = await fingerprints(secret, validated.value, validated.email)
    const conflict = () => respond(request, 409, { ok: false, code: 'idempotency_conflict' })
    if (mode === 'production') {
      const old = await rpc<string | null>('check_inquiry_receipt', { request_key: requestKey, fingerprint })
      if (old === 'duplicate') return respond(request, 200, { ok: true })
      if (old === 'conflict') return conflict()
      if (!await verifyChallenge(validated.token, tokenKey!, requestKey, expectedHosts)) {
        return respond(request, 400, { ok: false, code: 'challenge_required' })
      }
    }
    const outcome = await rpc<{ result: string; id?: string }>('submit_inquiry', {
      request_key: requestKey, fingerprint, sender_fingerprint: sender, payload: validated.value,
    })
    if (outcome.result === 'conflict') return conflict()
    if (outcome.result === 'limited') return respond(request, 429, { ok: false, code: 'rate_limited' }, { 'Retry-After': '3600' })
    if (outcome.result === 'accepted' && outcome.id) {
      // The committed outbox survives any delivery or finalization failure.
      await attemptDelivery(outcome.id).catch(() => {})
    } else if (outcome.result !== 'duplicate') throw new Error('Unexpected admission result')
    return respond(request, 200, { ok: true })
  } catch (error) {
    return failure(request, error)
  }
})
