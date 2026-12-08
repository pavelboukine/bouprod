import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ArrowRight, Eye, EyeOff, LoaderCircle, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { AdminClient } from '@/lib/supabase'
import logo from '@/assets/bouprod.png'
import { Link } from 'react-router'
import { useSignOut } from './use-sign-out'

export function AuthScreen({ children }: { children: ReactNode }) {
  return (
    <main className="auth-page">
      <section className="auth-panel" aria-labelledby="auth-title">
        <img className="auth-logo" src={logo} alt="BOUPROD" />
        <div className="brand-rule" aria-hidden="true" />
        <h1 id="auth-title">Administration</h1>
        {children}
      </section>
    </main>
  )
}

export function SignOutButton({ client }: { client: AdminClient }) {
  const { busy, error, signOut } = useSignOut(client)
  return (
    <div className="action-stack">
      <Button variant="outline" disabled={busy} onClick={() => void signOut()}>
        <LogOut /> {busy ? 'Signing out…' : 'Sign out'}
      </Button>
      {error && <p role="alert" className="form-error">Sign-out failed. Try again.</p>}
    </div>
  )
}

export function SignIn({ client }: { client: AdminClient }) {
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    setError('')
    setBusy(true)
    try {
      const { error: authError } = await client.auth.signInWithPassword({
        email: String(fields.get('email')).trim(),
        password: String(fields.get('password')),
      })
      if (authError) setError(authError.code === 'invalid_credentials'
        ? 'The email or password is incorrect.'
        : 'Sign-in is unavailable. Try again.')
    } catch {
      setError('Sign-in is unavailable. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthScreen>
      <p className="muted auth-description">Sign in with your BOUPROD team account.</p>
      <form className="sign-in-form" onSubmit={submit} aria-busy={busy}>
        <div className="field">
          <Label htmlFor="email">Email address</Label>
          <Input id="email" name="email" type="email" autoComplete="username" required disabled={busy} />
        </div>
        <div className="field">
          <Label htmlFor="password">Password</Label>
          <div className="password-field">
            <Input id="password" name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" required disabled={busy} />
            <Button type="button" variant="ghost" size="icon" onClick={() => setVisible(!visible)}
              aria-label={visible ? 'Hide password' : 'Show password'} disabled={busy}>
              {visible ? <EyeOff /> : <Eye />}
            </Button>
          </div>
        </div>
        {error && <p role="alert" className="form-error">{error}</p>}
        <Button type="submit" disabled={busy} className="submit-button">
          {busy ? 'Signing in…' : 'Sign in'} {busy ? <LoaderCircle className="animate-spin" /> : <ArrowRight />}
        </Button>
      </form>
      <Link className="text-link" to="/forgot-password">Forgot your password?</Link>
    </AuthScreen>
  )
}
