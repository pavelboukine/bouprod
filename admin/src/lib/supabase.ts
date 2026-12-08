import { createClient } from '@supabase/supabase-js'
import type { Database } from './database.types'
import { isApiUrl, isClientKey } from './client-config'

const url = import.meta.env.VITE_SUPABASE_URL?.trim() ?? ''
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? ''

export const supabase = isApiUrl(url) && isClientKey(key)
  ? createClient<Database>(url, key, { auth: { detectSessionInUrl: false, storageKey: 'bouprod-admin-auth' } })
  : null

export function createAccountLinkClient() {
  return createClient<Database>(url, key, {
    auth: { detectSessionInUrl: false, persistSession: false, autoRefreshToken: false, storageKey: 'bouprod-account-link' },
  })
}

export type AdminClient = NonNullable<typeof supabase>
