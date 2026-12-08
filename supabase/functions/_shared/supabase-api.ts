function namedKey(name: string) {
  const value = Deno.env.get(name)
  if (!value) return undefined
  return (JSON.parse(value) as Record<string, string | undefined>).default
}

export async function supabasePost(path: string, params: Record<string, unknown>, userAuthorization?: string) {
  const endpoint = Deno.env.get('SUPABASE_URL')
  const key = userAuthorization ? namedKey('SUPABASE_PUBLISHABLE_KEYS') ?? Deno.env.get('SUPABASE_ANON_KEY')
    : namedKey('SUPABASE_SECRET_KEYS') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!endpoint || !key) throw new Error('Database unavailable')
  const headers = new Headers({ apikey: key, 'content-type': 'application/json' })
  const authorization = userAuthorization ?? (key.startsWith('eyJ') ? 'Bearer ' + key : null)
  if (authorization) headers.set('authorization', authorization)
  return await fetch(`${endpoint}${path}`, {
    method: 'POST', headers, body: JSON.stringify(params), signal: AbortSignal.timeout(4000), redirect: 'error',
  })
}

export async function rpc<T>(name: string, params: Record<string, unknown>, userAuthorization?: string): Promise<T> {
  const response = await supabasePost('/rest/v1/rpc/' + name, params, userAuthorization)
  if (!response.ok) throw new Error('Database unavailable')
  if (response.status === 204) return null as T
  return await response.json() as T
}

export async function currentRole(authorization: string | null) {
  if (!authorization || !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization)) return null
  try {
    return await rpc<string | null>('admin_membership_role', {}, authorization)
  } catch {
    return null
  }
}

export async function staff(authorization: string | null) {
  const role = await currentRole(authorization)
  return role === 'editor' || role === 'administrator'
}
