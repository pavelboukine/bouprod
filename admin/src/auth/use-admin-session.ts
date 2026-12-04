import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useLocation } from 'react-router'
import type { AdminClient } from '@/lib/supabase'

export type TeamRole = 'administrator' | 'editor'

type Authorization =
  | { kind: 'allowed'; role: TeamRole }
  | { kind: 'denied' | 'unavailable' }

export function useAdminSession(client: AdminClient) {
  const [session, setSession] = useState<Session | null>()
  const [checked, setChecked] = useState<{
    userId: string
    locationKey: string
    attempt: number
    result: Authorization
  }>()
  const [attempt, setAttempt] = useState(0)
  const locationKey = useLocation().key
  const token = session?.access_token
  const userId = session?.user.id

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, next) => {
      if (!next) setChecked(undefined)
      setSession(next)
    })
    return () => subscription.unsubscribe()
  }, [client])

  useEffect(() => {
    if (!token || !userId) return
    const lifecycle = new AbortController()
    let checking = false

    async function check() {
      if (checking || !token || !userId) return
      checking = true
      const signal = AbortSignal.any([lifecycle.signal, AbortSignal.timeout(8000)])
      let result: Authorization
      try {
        const { data, error } = await client.rpc('admin_membership_role').abortSignal(signal)
        if (error) result = { kind: 'unavailable' }
        else if (data === 'administrator' || data === 'editor') result = { kind: 'allowed', role: data }
        else result = { kind: 'denied' }
      } catch {
        result = { kind: 'unavailable' }
      } finally {
        checking = false
      }
      if (!lifecycle.signal.aborted) setChecked({ userId, locationKey, attempt, result })
    }

    function checkVisible() {
      if (document.visibilityState === 'visible') void check()
    }

    void check()
    const interval = window.setInterval(checkVisible, 30_000)
    window.addEventListener('focus', checkVisible)
    document.addEventListener('visibilitychange', checkVisible)
    return () => {
      lifecycle.abort()
      window.clearInterval(interval)
      window.removeEventListener('focus', checkVisible)
      document.removeEventListener('visibilitychange', checkVisible)
    }
  }, [client, token, userId, locationKey, attempt])

  // Keep the same editor mounted during token renewal while its role is rechecked.
  const authorization = userId && checked?.userId === userId &&
    checked.locationKey === locationKey && checked.attempt === attempt ? checked.result : null

  return { session, authorization, retry: () => setAttempt(value => value + 1) }
}
