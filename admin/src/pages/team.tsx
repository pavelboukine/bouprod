import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ConfirmAction } from '@/components/publication-controls'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { teamRoleLabel } from '@/auth/account'
import type { TeamRole } from '@/auth/use-admin-session'
import type { AdminClient } from '@/lib/supabase'

async function listTeam(client: AdminClient, signal: AbortSignal) {
  const result = await client.rpc('list_team_members').abortSignal(signal)
  if (result.error) throw new Error('Team unavailable')
  return result.data
}

type Member = Awaited<ReturnType<typeof listTeam>>[number]
const inviteErrors: Record<string, string> = {
  invalid_invitation: 'Enter a valid email address and choose a role. Local invitations require a .test address.',
  already_member: 'This person already has a membership or invitation. Review their entry below.',
  existing_account: 'An Auth account already uses this email. Have the owner verify the account before granting access.',
  in_progress: 'An invitation is already being processed. Refresh the team list before trying again.',
  try_later: 'Email delivery is temporarily rate-limited. Try again later.',
  forbidden: 'An active administrator is required to send invitations.',
}

export default function Team({ client, userId, recheck }: { client: AdminClient; userId: string; recheck: () => void }) {
  const [members, setMembers] = useState<Member[] | 'error' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [inviting, setInviting] = useState(false)
  const [editing, setEditing] = useState<Member | null>(null)
  const [role, setRole] = useState<TeamRole>('editor')
  const [active, setActive] = useState(true)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const pending = useRef(false)
  const returnFocus = useRef<HTMLElement | null>(null)

  function reload() { setMembers(current => current === 'error' ? null : current); setAttempt(value => value + 1) }
  useEffect(() => {
    const controller = new AbortController()
    void listTeam(client, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(
      data => { if (!controller.signal.aborted) setMembers(data) },
      () => { if (!controller.signal.aborted) setMembers('error') },
    )
    return () => controller.abort()
  }, [client, attempt])

  async function sendInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return
    const form = event.currentTarget
    const fields = new FormData(form)
    pending.current = true
    setInviting(true)
    setError('')
    setNotice('')
    try {
      const result = await client.functions.invoke<{ code: string }>('team-invite', {
        body: { email: fields.get('email'), role: fields.get('role') }, signal: AbortSignal.timeout(20_000),
      })
      if (result.error) {
        const code = result.error.context instanceof Response ? (await result.error.context.json()).code : ''
        setError(inviteErrors[code] ?? 'Could not confirm the invitation. Refresh the team list before retrying.')
      } else if (result.data?.code === 'invited') {
        form.reset()
        setNotice('Invitation sent.')
        reload()
      } else setError('Could not confirm the invitation. Refresh the team list before retrying.')
    } catch { setError('Could not confirm the invitation. Refresh the team list before retrying.') }
    finally { pending.current = false; setInviting(false) }
  }

  function closeEdit() {
    setEditing(null)
    requestAnimationFrame(() => returnFocus.current?.focus())
  }

  async function save() {
    if (!editing || pending.current) return
    pending.current = true
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const result = await client.from('team_members').update({ role, is_active: active })
        .eq('user_id', editing.user_id).eq('updated_at', editing.updated_at)
        .select('user_id').abortSignal(AbortSignal.timeout(8000)).maybeSingle()
      if (result.error?.code === '23514') {
        setError('At least one active administrator is required.')
      } else if (result.error) throw new Error('Save failed')
      else if (!result.data) {
        setError('This membership changed in another session. Review the refreshed list.')
        reload()
      } else {
        setNotice('Membership updated.')
        reload()
        if (editing.user_id === userId) recheck()
      }
      closeEdit()
    } catch { setError('Could not save the membership. Try again.'); closeEdit() }
    finally { pending.current = false; setSaving(false) }
  }

  const finalAdmin = Array.isArray(members) && members.filter(member => member.role === 'administrator' && member.is_active && !member.invited).length === 1
  const locked = editing?.role === 'administrator' && editing.is_active && !editing.invited && finalAdmin

  return <>
    <div className="page-intro"><h1>Team</h1></div>
    <Card className="team-panel"><CardContent>
      <h2>Invite a team member</h2>
      <form className="team-invite editor-panels" onSubmit={sendInvite}>
        <label className="field">Email address<Input name="email" type="email" autoComplete="off" required maxLength={254} disabled={inviting} /></label>
        <label className="field"><span id="invite-role-label">Role</span>
          <select name="role" aria-labelledby="invite-role-label" defaultValue="editor" disabled={inviting}>
            <option value="editor">Editor</option><option value="administrator">Administrator</option>
          </select>
        </label>
        <Button type="submit" disabled={inviting || saving}>{inviting ? 'Sending…' : 'Send invitation'}</Button>
      </form>
    </CardContent></Card>
    {error && <p className="form-error editor-feedback" role="alert">{error}</p>}
    {notice && <p className="editor-feedback" role="status">{notice}</p>}
    <section className="team-panel taxonomy-results" aria-label="Team members">
      {!members ? <p role="status">Loading team members…</p> : members === 'error' ?
        <div role="alert"><p>Could not load the team.</p><Button variant="outline" onClick={reload}>Try again</Button></div> :
        !members.length ? <p className="muted">No team members yet.</p> :
        <ul className="team-list" aria-label="Memberships">{members.map(member => <li key={member.user_id}><Card>
          <CardContent className="team-member">
            <div><h2>{member.name || member.email || 'Team member'} {member.user_id === userId && <small className="muted">You</small>}</h2>
              {member.name && member.email && <p className="muted">{member.email}</p>}
              <div className="project-badges"><Badge variant="outline">{teamRoleLabel[member.role as TeamRole]}</Badge>
                <Badge variant={member.is_active ? 'secondary' : 'outline'}>{member.is_active ? 'Active' : 'Inactive'}</Badge>
                {member.invited && <Badge variant="outline">Invitation pending</Badge>}</div></div>
            <Button variant="outline" disabled={inviting || saving} aria-label={`Manage ${member.email || member.name || 'team member'}`}
              onClick={event => {
                returnFocus.current = event.currentTarget
                setRole(member.role as TeamRole); setActive(member.is_active); setEditing(member)
              }}>Manage</Button>
          </CardContent>
        </Card></li>)}</ul>}
    </section>
    {editing && <ConfirmAction title="Manage membership" label={saving ? 'Saving…' : 'Save membership'}
      disabled={saving || locked || (role === editing.role && active === editing.is_active)} onClose={closeEdit}
      onConfirm={() => void save()}>
      <p>{editing.email || editing.name || 'Team member'}</p>
      {locked ? <p>The final active administrator must remain active and keep the Administrator role.</p> :
        <div className="editor-panels team-options">
          <label className="field"><span id="member-role-label">Role</span>
            <select aria-labelledby="member-role-label" value={role} onChange={event => setRole(event.target.value as TeamRole)} disabled={saving}>
              <option value="editor">Editor</option><option value="administrator">Administrator</option>
            </select></label>
          <label className="field"><span id="member-access-label">Access</span>
            <select aria-labelledby="member-access-label" value={active ? 'active' : 'inactive'} onChange={event => setActive(event.target.value === 'active')} disabled={saving}>
              <option value="active">Active</option><option value="inactive">Inactive</option>
            </select></label>
          {!active && <p>Deactivation revokes access to BOUPROD Administration and keeps the Auth account.</p>}
        </div>}
    </ConfirmAction>}
  </>
}
