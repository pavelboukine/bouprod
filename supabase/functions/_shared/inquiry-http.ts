const localOrigins = [5173, 5174, 8000].flatMap(port => ['localhost', '127.0.0.1'].map(host => `http://${host}:${port}`))
const limit = 32 * 1024
const hostedRuntime = Boolean(Deno.env.get('DENO_DEPLOYMENT_ID'))
const localRuntime = Deno.env.get('SUPABASE_URL') === 'http://kong:8000' && !hostedRuntime
export const mode = Deno.env.get('INQUIRY_MODE') === 'local' && localRuntime ? 'local'
  : Deno.env.get('INQUIRY_MODE') === 'production' && hostedRuntime ? 'production' : 'disabled'

const configuredOrigins = (Deno.env.get('INQUIRY_ALLOWED_ORIGINS') ?? '').split(',').map(value => value.trim()).filter(value => {
  try { const url = new URL(value); return url.protocol === 'https:' && url.origin === value }
  catch { return false }
})
export const productionOriginsConfigured = configuredOrigins.length > 0
const origins = mode === 'local' ? localOrigins : configuredOrigins

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code) }
}

export function respond(request: Request, status: number, body?: unknown, headers?: HeadersInit) {
  const output = new Headers(headers)
  output.set('Cache-Control', 'no-store')
  output.set('X-Content-Type-Options', 'nosniff')
  output.set('Vary', 'Origin')
  const origin = request.headers.get('origin')
  if (origin && origins.includes(origin)) {
    output.set('Access-Control-Allow-Origin', origin)
    output.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
    output.set('Access-Control-Allow-Headers', 'content-type, idempotency-key, authorization, apikey, x-client-info')
    output.set('Access-Control-Expose-Headers', 'Retry-After')
  }
  if (body === undefined) return new Response(null, { status, headers: output })
  return Response.json(body, { status, headers: output })
}

export function preflight(request: Request) {
  const origin = request.headers.get('origin')
  if (origin && !origins.includes(origin)) return respond(request, 403, { ok: false, code: 'origin_not_allowed' })
  if (request.method === 'OPTIONS') return respond(request, 204)
  if (request.method !== 'POST') return respond(request, 405, { ok: false, code: 'method_not_allowed' }, { Allow: 'POST, OPTIONS' })
  return null
}

export async function readJson(request: Request, maxBytes = limit): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'unsupported_media_type')
  }
  if (Number(request.headers.get('content-length')) > maxBytes) throw new HttpError(413, 'payload_too_large')
  const reader = request.body?.getReader()
  if (!reader) throw new HttpError(400, 'invalid_json')
  const deadline = AbortSignal.timeout(5000)
  const cancel = () => { void reader.cancel().catch(() => {}) }
  deadline.addEventListener('abort', cancel, { once: true })
  const bytes = new Uint8Array(maxBytes)
  let length = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (deadline.aborted) throw new HttpError(408, 'request_timeout')
      if (done) break
      if (length + value.byteLength > maxBytes) {
        cancel()
        throw new HttpError(413, 'payload_too_large')
      }
      bytes.set(value, length)
      length += value.byteLength
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)))
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(400, 'invalid_json')
  } finally {
    deadline.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

export function failure(request: Request, error: unknown) {
  if (error instanceof HttpError) return respond(request, error.status, { ok: false, code: error.code })
  return respond(request, 503, { ok: false, code: 'temporarily_unavailable' }, { 'Retry-After': '30' })
}
