import { failure, mode, preflight, readJson, respond } from '../_shared/inquiry-http.ts'
import { object, uuid } from '../_shared/inquiry-input.ts'
import { attemptDelivery } from '../_shared/inquiry-mail.ts'
import { rpc, staff } from '../_shared/inquiry-store.ts'

async function scheduler(authorization: string | null) {
  const secret = Deno.env.get('INQUIRY_WORKER_TOKEN')
  if (!secret || secret.length < 32 || !authorization?.startsWith('Bearer ') || authorization.length > 1024) return false
  const encoder = new TextEncoder()
  const [supplied, expected] = await Promise.all([authorization.slice(7), secret].map(async value =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))))
  return supplied.reduce((difference, byte, index) => difference | (byte ^ expected[index]), 0) === 0
}

Deno.serve(async request => {
  const rejected = preflight(request)
  if (rejected) return rejected
  try {
    if (mode === 'disabled') throw new Error('Delivery is disabled')
    const body = await readJson(request, 1024)
    if (!object(body)) return respond(request, 400, { ok: false, code: 'invalid_fields' })
    const authorization = request.headers.get('Authorization')
    if (!Object.keys(body).length) {
      if (!await scheduler(authorization)) return respond(request, 403, { ok: false, code: 'forbidden' })
      await rpc('prune_inquiry_receipts', {})
      const outcomes = await Promise.all(Array.from({ length: 3 }, () => attemptDelivery()))
      return respond(request, 200, { ok: true, processed: outcomes.filter(result => result !== 'unavailable').length })
    }
    if (Object.keys(body).length !== 1 || typeof body.id !== 'string' || !uuid.test(body.id)) {
      return respond(request, 400, { ok: false, code: 'invalid_fields' })
    }
    if (!await staff(authorization)) return respond(request, 403, { ok: false, code: 'forbidden' })
    const result = await attemptDelivery(body.id, true)
    if (result === 'unavailable') return respond(request, 409, { ok: false, code: 'notification_unavailable' })
    return respond(request, 200, { ok: true, status: result })
  } catch (error) {
    return failure(request, error)
  }
})
