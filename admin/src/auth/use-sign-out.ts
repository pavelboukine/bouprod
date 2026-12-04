import { useState } from 'react'
import type { AdminClient } from '@/lib/supabase'

export function useSignOut(client: AdminClient) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function signOut() {
    setBusy(true)
    setError(false)
    try {
      const { error } = await client.auth.signOut({ scope: 'local' })
      if (error) setError(true)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return { busy, error, signOut }
}
