import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { AdminClient } from '@/lib/supabase'
import { OrderButtons, OrganizationPicker, OrganizationStatus } from './organization-components'
import { readProjectOrganizations, relationships } from './queries'
import type { Organization, ProjectOrganization } from './queries'

function roleOptions() {
  return Object.entries(relationships).map(([value, label]) => <option key={value} value={value}>{label}</option>)
}

export function ProjectOrganizations({ client, projectId, onActivityChange, disabled }: {
  client: AdminClient; projectId: string; onActivityChange: (active: boolean) => void; disabled: boolean
}) {
  const [rows, setRows] = useState<ProjectOrganization[] | 'error' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [picker, setPicker] = useState(false)
  const [selection, setSelection] = useState<Organization | null>(null)
  const [role, setRole] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const pending = useRef(false)
  const locked = disabled || busy

  useEffect(() => {
    const controller = new AbortController()
    void readProjectOrganizations(client, projectId, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(
      data => { if (!controller.signal.aborted) setRows(data) },
      () => { if (!controller.signal.aborted) setRows('error') },
    )
    return () => controller.abort()
  }, [client, projectId, attempt])

  async function save(desired: ProjectOrganization[], adding = false) {
    if (!Array.isArray(rows) || disabled || pending.current) return
    const snapshot = (items: ProjectOrganization[]) => items.map(({ organization_id, relationship }) => ({ organization_id, relationship }))
    pending.current = true
    setBusy(true)
    onActivityChange(true)
    setError('')
    setNotice('')
    try {
      const { error } = await client.rpc('save_project_organizations', {
        target_project: projectId, expected_links: snapshot(rows), desired_links: snapshot(desired),
      }).abortSignal(AbortSignal.timeout(10000))
      if (error?.code === '40001') {
        setRows(null)
        setAttempt(value => value + 1)
        setError('Project organizations changed in another session. Review the refreshed list and try again.')
      } else if (error) setError('Could not save project organizations. Try again.')
      else {
        setRows(desired)
        setNotice('Project organizations saved.')
        if (adding) { setSelection(null); setRole('') }
      }
    } catch { setError('Could not save project organizations. Try again.') }
    finally { pending.current = false; setBusy(false); onActivityChange(false) }
  }

  const associated = new Set(Array.isArray(rows) ? rows.map(row => row.organization_id) : [])
  return <Card className="publication-panel"><CardContent>
    <details className="editor-advanced">
      <summary>Partners &amp; Sponsors</summary>
      <div className="editor-section-heading relationship-help">
        <p className="muted">Associations save immediately. Removing one keeps the organization and its logo.</p>
        <Button variant="outline" disabled={locked || !Array.isArray(rows)} onClick={() => setPicker(true)}>Select organization</Button>
      </div>
      {error && <p role="alert" className="form-error">{error}</p>}
      {notice && <p role="status" className="muted">{notice}</p>}
      {busy && <p role="status">Saving project organizations…</p>}
      {rows === 'error' ? <div role="alert"><p>Could not load project organizations.</p>
        <Button variant="outline" onClick={() => { setRows(null); setAttempt(value => value + 1) }}>Try again</Button></div> :
        !rows ? <p className="muted">Loading organizations…</p> : !rows.length ? <p className="muted">No organizations associated.</p> :
        <ol className="organization-links" aria-label="Project organizations">{rows.map((link, index) => {
          const name = link.organizations?.name ?? 'Organization'
          return <li key={link.organization_id}>
            <div><strong>{name}</strong>{link.organizations && <div><OrganizationStatus status={link.organizations.status} /></div>}</div>
            <label className="field"><span className="sr-only">Relationship for {name}</span>
              <select value={link.relationship} disabled={locked} onChange={event => void save(rows.map(row =>
                row.organization_id === link.organization_id ? { ...row, relationship: event.target.value } : row))}>
                {roleOptions()}
              </select></label>
            <div className="editor-actions"><OrderButtons label={name} first={index === 0} last={index === rows.length - 1}
              disabled={locked} move={direction => {
                const next = [...rows]
                next.splice(index, 1)
                next.splice(index + direction, 0, link)
                void save(next)
              }} />
              <Button variant="ghost" disabled={locked} aria-label={`Remove ${name} from project`} onClick={() =>
                void save(rows.filter(row => row.organization_id !== link.organization_id))}>Remove</Button></div>
          </li>
        })}</ol>}
      {selection && Array.isArray(rows) && <div className="organization-link-draft">
        <p><strong>{selection.name}</strong></p>
        <label className="field"><span id="new-organization-role">Relationship</span>
          <select aria-labelledby="new-organization-role" value={role} disabled={locked} onChange={event => setRole(event.target.value)}>
            <option value="">Choose a relationship</option>{roleOptions()}
          </select></label>
        <div className="editor-actions"><Button variant="outline" disabled={locked} onClick={() => setSelection(null)}>Cancel</Button>
          <Button disabled={locked || !role || associated.has(selection.id)} onClick={() => void save([...rows, {
            organization_id: selection.id, relationship: role, organizations: { id: selection.id, name: selection.name, status: selection.status },
          }], true)}>Add association</Button></div>
      </div>}
    </details>
    {picker && <OrganizationPicker client={client} associated={associated} onClose={() => setPicker(false)} onSelect={async organization => {
      setRole('')
      setSelection(organization)
      setError('')
    }} />}
  </CardContent></Card>
}
