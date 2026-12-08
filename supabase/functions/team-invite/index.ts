import { HttpError, readJson } from '../_shared/inquiry-http.ts'
import { emailAddress, object } from '../_shared/inquiry-input.ts'
import { currentRole, rpc, supabasePost } from '../_shared/supabase-api.ts'

const local = Deno.env.get('SUPABASE_URL') === 'http://kong:8000' && !Deno.env.get('DENO_DEPLOYMENT_ID')
const hosted = Boolean(Deno.env.get('DENO_DEPLOYMENT_ID'))
const adminOrigin = local ? 'http://127.0.0.1:5174' : Deno.env.get('TEAM_ADMIN_ORIGIN') ?? ''

function approvedOrigin() {
  try {
    const value = new URL(adminOrigin)
    return value.origin === adminOrigin && (local || (hosted && value.protocol === 'https:'))
  } catch { return false }
}

Deno.serve(async request => {
  const origin = request.headers.get('origin')
  const headers = new Headers({ 'cache-control': 'no-store', vary: 'Origin', 'x-content-type-options': 'nosniff' })
  const reply = (status: number, code: string) => Response.json({ code }, { status, headers })
  if (!approvedOrigin()) return reply(503, 'unavailable')
  if (origin && origin !== adminOrigin) return reply(403, 'forbidden')
  if (origin) {
    headers.set('access-control-allow-origin', origin)
    headers.set('access-control-allow-headers', 'authorization, apikey, content-type, x-client-info')
    headers.set('access-control-allow-methods', 'POST, OPTIONS')
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (request.method !== 'POST') { headers.set('allow', 'POST, OPTIONS'); return reply(405, 'method_not_allowed') }
  const authorization = request.headers.get('authorization')
  if (!authorization || await currentRole(authorization) !== 'administrator') return reply(403, 'forbidden')

  try {
    const body = await readJson(request, 1024)
    if (!object(body) || Object.keys(body).some(key => key !== 'email' && key !== 'role') || typeof body.email !== 'string') {
      return reply(400, 'invalid_invitation')
    }
    const address = emailAddress(body.email.trim().toLowerCase())
    const role = body.role === undefined ? 'editor' : body.role
    if (!address || (local && !address.endsWith('.test')) || (role !== 'editor' && role !== 'administrator')) {
      return reply(400, 'invalid_invitation')
    }
    const reservation = await rpc<{ result: string; ticket?: string }>('reserve_team_invite', { address, member_role: role }, authorization)
    if (reservation.result !== 'reserved' || !reservation.ticket) return reply(409, reservation.result)
    if (await currentRole(authorization) !== 'administrator') {
      await rpc('cancel_team_invite', { invitation: reservation.ticket })
      return reply(403, 'forbidden')
    }
    const redirect = adminOrigin + '/auth/invite'
    const sent = await supabasePost('/auth/v1/invite?redirect_to=' + encodeURIComponent(redirect), {
      email: address, data: { bouprod_invite: reservation.ticket },
    })
    void sent.body?.cancel().catch(() => {})
    if (!sent.ok) {
      await rpc('cancel_team_invite', { invitation: reservation.ticket })
      return reply(sent.status === 429 ? 429 : 503, sent.status === 429 ? 'try_later' : 'unavailable')
    }
    return reply(200, 'invited')
  } catch (error) {
    if (error instanceof HttpError) return reply(error.status, error.code)
    return reply(503, 'unavailable')
  }
})
