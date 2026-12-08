import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { createAccountLinkClient } from '@/lib/supabase'
import type { AdminClient } from '@/lib/supabase'
import { AuthScreen, SignOutButton } from './sign-in'
import type { TeamRole } from './use-admin-session'

export const teamRoleLabel = { administrator: 'Administrator', editor: 'Editor' } as const

export function RecoveryRequest({ client }: { client: AdminClient }) {
  const [status, setStatus] = useState<'idle' | 'busy' | 'done' | 'error'>('idle')

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (status === 'busy' || status === 'done') return
    const fields = new FormData(event.currentTarget)
    setStatus('busy')
    try {
      const response = await client.auth.resetPasswordForEmail(String(fields.get('email')).trim(), {
        redirectTo: window.location.origin + '/auth/recovery',
      })
      setStatus(response.error ? 'error' : 'done')
    } catch { setStatus('error') }
  }

  return <AuthScreen>
    <h2 className="access-heading">Reset your password</h2>
    {status === 'done' ? <p role="status" className="muted auth-description">If a BOUPROD account exists for this address, you’ll receive a reset link.</p> :
      <form className="sign-in-form" onSubmit={send}>
        <label className="field">Email address<Input name="email" type="email" autoComplete="email" maxLength={254} required disabled={status === 'busy'} /></label>
        {status === 'error' && <p role="alert" className="form-error">Could not request a reset link. Try again later.</p>}
        <Button disabled={status === 'busy'} type="submit">{status === 'busy' ? 'Sending…' : 'Send reset link'}</Button>
      </form>}
    <Link className="text-link" to="/sign-in">Back to sign in</Link>
  </AuthScreen>
}

function PasswordForm({ client, current, saved }: { client: AdminClient; current?: boolean; saved?: () => void }) {
  const [status, setStatus] = useState<'idle' | 'busy' | 'done'>('idle')
  const [error, setError] = useState('')
  const pending = useRef(false)
  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const password = String(fields.get('new_password'))
    if (password !== fields.get('confirm_password')) { setError('The new passwords must match.'); return }
    if ([...password].length < 12 || new TextEncoder().encode(password).length > 72) {
      setError('Use at least 12 characters and at most 72 bytes.'); return
    }
    pending.current = true
    setStatus('busy')
    setError('')
    try {
      const existing = current ? { current_password: String(fields.get('current_password')) } : {}
      const result = await client.auth.updateUser({ password, ...existing })
      if (result.error) {
        setStatus('idle')
        setError(result.error.code === 'invalid_credentials' ? 'The current password is incorrect.' :
          result.error.code === 'same_password' ? 'Choose a different password.' : 'Could not change the password. Check your current password or request a reset link.')
        return
      }
      form.reset()
      setStatus('done')
      saved?.()
    } catch {
      setStatus('idle')
      setError('Could not change the password. Try again.')
    } finally { pending.current = false }
  }
  return <form className="sign-in-form" onSubmit={change}>
    {current && <label className="field">Current password
      <Input type="password" name="current_password" autoComplete="current-password" required disabled={status === 'busy'} />
    </label>}
    <label className="field">New password
      <Input type="password" name="new_password" autoComplete="new-password" required minLength={12} maxLength={72} disabled={status === 'busy'} />
    </label>
    <label className="field">Confirm new password
      <Input type="password" name="confirm_password" autoComplete="new-password" required minLength={12} maxLength={72} disabled={status === 'busy'} />
    </label>
    <p className="muted">Use at least 12 characters.</p>
    {error && <p role="alert" className="form-error">{error}</p>}
    {status === 'done' && <p role="status">Password updated.</p>}
    <Button disabled={status === 'busy'} type="submit">{status === 'busy' ? 'Saving…' : 'Save password'}</Button>
  </form>
}

export function AccountLink({ kind }: { kind: 'invite' | 'recovery' }) {
  const [token, setToken] = useState(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get('token_hash') ?? ''
    return /^[a-f\d]{56}(?:[a-f\d]{8})?$/i.test(value) ? value : ''
  })
  const [client, setClient] = useState<AdminClient | null>(null)
  const [status, setStatus] = useState<'ready' | 'busy' | 'verified' | 'invalid' | 'done'>('ready')
  const pending = useRef(false)
  useEffect(() => {
    // Clear the token before loading protected content or navigating anywhere else.
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname)
  }, [])

  async function verify() {
    if (!token || pending.current) return
    pending.current = true
    setStatus('busy')
    const scoped = createAccountLinkClient()
    try {
      const response = await scoped.auth.verifyOtp({ token_hash: token, type: kind })
      const membership = response.error ? null : await scoped.rpc('admin_membership_role')
      if (!response.data.session || !membership?.data || membership.error) { setStatus('invalid'); return }
      setClient(scoped)
      setStatus('verified')
    } catch { setStatus('invalid') } finally { pending.current = false; setToken('') }
  }

  return <AuthScreen>
    <h2 className="access-heading">{kind === 'invite' ? 'Set up your account' : 'Choose a new password'}</h2>
    {status === 'verified' && client && <PasswordForm client={client} saved={() => { void client.auth.signOut(); setStatus('done') }} />}
    {status === 'done' && <p role="status">Password saved. Sign in with your BOUPROD account.</p>}
    {(status === 'invalid' || (status === 'ready' && !token)) &&
      <p role="status" className="muted auth-description">If this link is unavailable, request a new password reset link or contact your BOUPROD administrator.</p>}
    {((status === 'ready' && token) || status === 'busy') &&
      <Button onClick={() => void verify()} disabled={status === 'busy'}>{status === 'busy' ? 'Verifying…' : 'Continue securely'}</Button>}
    <Link className="text-link" to={status === 'done' ? '/sign-in' : '/forgot-password'}>
      {status === 'done' ? 'Back to sign in' : 'Request a reset link'}
    </Link>
  </AuthScreen>
}

export function Account({ client, email, role }: { client: AdminClient; email: string; role: TeamRole }) {
  return <>
    <div className="page-intro"><h1>Account</h1><p className="muted account-identity">{email} · {teamRoleLabel[role]}</p></div>
    <Card className="account-card"><CardContent>
      <h2>Change password</h2>
      <PasswordForm client={client} current />
      <Link className="text-link" to="/forgot-password">Request a password reset link</Link>
      <div className="relationship-help"><SignOutButton client={client} /></div>
    </CardContent></Card>
  </>
}
