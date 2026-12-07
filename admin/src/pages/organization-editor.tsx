import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useBeforeUnload, useBlocker, useNavigate, useParams } from 'react-router'
import { ArrowLeft, Save } from 'lucide-react'
import { ConfirmAction, PublicationControls } from '@/components/publication-controls'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import type { PublicationStatus } from '@/lib/publication'
import type { AdminClient } from '@/lib/supabase'
import { MediaPicker } from '@/media/media-picker'
import { UploadQueue } from '@/media/upload-queue'
import { LogoPreview, OrganizationStatus } from '@/organizations/organization-components'
import { organizationQuery } from '@/organizations/queries'
import type { Organization, OrganizationLogo } from '@/organizations/queries'

const empty = { name: '', website: '', description_en: '', description_fr: '', featured: false }
type Fields = typeof empty

function fields(record: Organization | null): Fields {
  return record ? {
    name: record.name, website: record.website_url ?? '', description_en: record.description_en ?? '',
    description_fr: record.description_fr ?? '', featured: record.is_featured,
  } : empty
}

function normalizeWebsite(value: string) {
  if (!value) return null
  if (!/^https?:\/\//i.test(value) || /[\s\\]/u.test(value)) throw new Error('Invalid website')
  const url = new URL(value)
  if (!url.hostname || url.username || url.password) throw new Error('Invalid website')
  return url.href
}

export default function OrganizationEditor({ client, isAdmin }: { client: AdminClient; isAdmin: boolean }) {
  const { id } = useParams()
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ id: string; attempt: number; data: Organization | 'error' | null }>()
  const valid = !id || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
  const result = loaded && loaded.id === id && loaded.attempt === attempt ? loaded : undefined

  useEffect(() => {
    if (!id || !valid) return
    const controller = new AbortController()
    void organizationQuery(client).eq('id', id).abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]))
      .maybeSingle().then(response => {
        if (!controller.signal.aborted) setLoaded({ id, attempt, data: response.error ? 'error' : response.data })
      })
    return () => controller.abort()
  }, [client, id, attempt, valid])

  if (!id || (result?.data && result.data !== 'error')) {
    return <Editor key={id ?? 'new'} client={client} isAdmin={isAdmin} initial={result?.data && result.data !== 'error' ? result.data : null} />
  }
  return <section className="page-intro">
    <Link to="/organizations" className="editor-back project-title-link"><ArrowLeft size={16} /> Partners &amp; Clients</Link>
    <h1>{!valid || result?.data === null ? 'Organization not found' : 'Edit organization'}</h1>
    {valid && !result && <p role="status">Loading organization…</p>}
    {result?.data === 'error' && <div role="alert"><p>Could not load the organization.</p>
      <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div>}
  </section>
}

function Editor({ client, isAdmin, initial }: { client: AdminClient; isAdmin: boolean; initial: Organization | null }) {
  const navigate = useNavigate()
  const [record, setRecord] = useState(initial)
  const [form, setForm] = useState(() => fields(initial))
  const [logo, setLogo] = useState<OrganizationLogo | null>(initial?.logo ?? null)
  const [language, setLanguage] = useState<'en' | 'fr'>('en')
  const [picker, setPicker] = useState(false)
  const [uploadActive, setUploadActive] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [referenced, setReferenced] = useState(record?.project_organizations[0]?.count ?? 0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const pending = useRef(false)
  const leaving = useRef(false)
  const status = record?.status ?? 'draft'
  const original = fields(record)
  const dirty = (Object.keys(form) as (keyof Fields)[]).some(key => form[key] !== original[key]) ||
    logo?.id !== record?.logo?.id
  const busy = saving || uploadActive
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    !leaving.current && (dirty || busy) && currentLocation.pathname !== nextLocation.pathname)
  useBeforeUnload(event => { if (dirty || busy) { event.preventDefault(); event.returnValue = '' } })

  function change(name: keyof Fields, value: string | boolean) {
    setForm(current => ({ ...current, [name]: value }))
    setNotice('')
    setError('')
  }

  function chooseLogo(value: OrganizationLogo | null) {
    setLogo(value)
    setError('')
    setNotice('')
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (pending.current || uploadActive || (record && !dirty)) return
    if (!form.name.trim()) { setError('Enter an organization name.'); return }
    let website
    try { website = normalizeWebsite(form.website.trim()) }
    catch { setError('Enter a valid HTTP or HTTPS website address without credentials.'); return }
    const values = {
      name: form.name.trim(), website_url: website, logo_asset_id: logo?.id ?? null,
      description_en: form.description_en.trim() || null, description_fr: form.description_fr.trim() || null,
      is_featured: form.featured, ...(!form.featured ? { featured_order: null } : {}),
    }
    pending.current = true
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const result = await (record ? client.from('organizations').update(values).eq('id', record.id).eq('updated_at', record.updated_at) :
        client.from('organizations').insert(values)).select().abortSignal(AbortSignal.timeout(10000)).maybeSingle()
      if (result.error?.code === '23505') setError('An organization with this name already exists.')
      else if (result.error) setError('Could not save the organization. Check the website and logo, then try again.')
      else if (!result.data) setError('This organization changed in another session. Copy your edits before reopening it.')
      else if (!record) {
        leaving.current = true
        void navigate('/organizations/' + result.data.id, { replace: true })
      } else {
        const saved = { ...result.data, logo, project_organizations: record.project_organizations }
        setRecord(saved)
        setForm(fields(saved))
        setNotice('Changes saved.')
      }
    } catch { setError('Could not save the organization. Try again.') }
    finally { pending.current = false; setSaving(false) }
  }

  async function publish(next: PublicationStatus) {
    if (!record || dirty || busy || pending.current) return
    pending.current = true
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const result = await client.from('organizations').update({ status: next }).eq('id', record.id)
        .eq('updated_at', record.updated_at).select().abortSignal(AbortSignal.timeout(10000)).maybeSingle()
      if (result.error) setError('Could not change publication status. Try again.')
      else if (!result.data) setError('This organization changed in another session. Reopen it before changing status.')
      else {
        setRecord({ ...record, ...result.data })
        setNotice(next === 'published' ? 'Organization published.' : next === 'archived' ? 'Organization archived.' : 'Organization returned to draft.')
      }
    } catch { setError('Could not change publication status. Try again.') }
    finally { pending.current = false; setSaving(false) }
  }

  async function remove() {
    if (!record || !isAdmin || referenced || dirty || busy || pending.current) return
    setDeleting(false)
    pending.current = true
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const result = await client.from('organizations').delete().eq('id', record.id).eq('updated_at', record.updated_at)
        .select('id').abortSignal(AbortSignal.timeout(10000)).maybeSingle()
      if (result.error?.code === '23503') {
        const { count } = await client.from('project_organizations').select('organization_id', { count: 'exact', head: true })
          .eq('organization_id', record.id).abortSignal(AbortSignal.timeout(8000))
        if (count !== null) setReferenced(count)
        setError('Projects or testimonials reference this organization. Clear those associations before deleting it.')
      } else if (result.error) setError('Could not delete the organization. Try again.')
      else if (!result.data) setError('This organization changed in another session. Reopen it before deleting.')
      else {
        leaving.current = true
        void navigate('/organizations', { replace: true })
      }
    } catch { setError('Could not delete the organization. Try again.') }
    finally { pending.current = false; setSaving(false) }
  }

  const description = `description_${language}` as const
  return <>
    <Link to="/organizations" className="editor-back project-title-link"><ArrowLeft size={16} /> Partners &amp; Clients</Link>
    <form className="taxonomy-editor" noValidate onSubmit={event => void save(event)}>
      <div className="page-intro project-editor-heading">
        <div><h1>{record?.name ?? 'New organization'}</h1><OrganizationStatus status={status} /></div>
        <div className="editor-actions">{dirty && <span className="muted">Unsaved changes</span>}
          <Button type="submit" disabled={busy || Boolean(record && !dirty)}><Save />{saving ? 'Working…' : record ? 'Save changes' : 'Create draft'}</Button>
        </div>
      </div>
      {error && <p role="alert" className="editor-feedback form-error">{error}</p>}
      {notice && <p role="status" className="editor-feedback">{notice}</p>}
      <fieldset disabled={saving} className="editor-panels">
        <Card><CardContent>
          <h2>Organization details</h2>
          <div className="editor-fields">
            <label className="field">Organization name<Input value={form.name} required onChange={event => change('name', event.target.value)} /></label>
            <label className="field">Website<Input type="url" value={form.website} placeholder="https://example.com" onChange={event => change('website', event.target.value)} /></label>
          </div>
          <div className="editor-copy">
            <div className="editor-section-heading"><h2>Description</h2><div className="project-view-controls" role="group" aria-label="Description language">
              <Button type="button" variant={language === 'en' ? 'secondary' : 'ghost'} aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>English</Button>
              <Button type="button" variant={language === 'fr' ? 'secondary' : 'ghost'} aria-pressed={language === 'fr'} onClick={() => setLanguage('fr')}>French</Button>
            </div></div>
            <label className="field">{language === 'en' ? 'English description' : 'French description'}
              <textarea lang={language} rows={4} value={form[description]} onChange={event => change(description, event.target.value)} /></label>
          </div>
          <label className="editor-date-toggle relationship-help"><input type="checkbox" checked={form.featured}
            onChange={event => change('featured', event.target.checked)} /> Include on the homepage</label>
        </CardContent></Card>
      </fieldset>
    </form>
    <Card className="publication-panel taxonomy-editor"><CardContent>
      <div className="editor-section-heading"><h2>Organization logo</h2><div className="editor-actions">
        <Button variant="outline" disabled={busy} onClick={() => setPicker(true)}>Select logo from Media Library</Button>
        {logo && <Button variant="ghost" disabled={busy} onClick={() => chooseLogo(null)}>Clear logo</Button>}
      </div></div>
      {logo ? <div className="logo-surfaces">
        <figure><LogoPreview client={client} logo={logo} surface="light" /><figcaption>Light background</figcaption></figure>
        <figure><LogoPreview client={client} logo={logo} surface="dark" /><figcaption>Dark background</figcaption></figure>
      </div> : <p className="muted relationship-help">No logo selected.</p>}
      <p className="muted relationship-help">Save the organization to apply logo changes.</p>
      <UploadQueue client={client} imagePurpose="logo" disabled={saving} onActivityChange={setUploadActive} attach={async asset => chooseLogo(asset)} />
      {picker && <MediaPicker client={client} cover logo associated={new Set()} currentCover={logo?.id} onClose={() => setPicker(false)}
        onSelect={async assets => chooseLogo(assets[0])} />}
    </CardContent></Card>
    {record && <Card className="publication-panel taxonomy-editor"><CardContent>
      <h2>Publication</h2>
      <p className="muted relationship-help">A published organization appears publicly when featured on the homepage or linked to a public project.</p>
      <PublicationControls subject="organization" status={status} ready={Boolean(record.name.trim())} dirty={dirty} busy={busy} onChange={next => void publish(next)} />
    </CardContent></Card>}
    {record && <Card className="publication-panel taxonomy-editor"><CardContent>
      <div className="editor-section-heading"><h2>Associated projects</h2>
        {isAdmin && referenced === 0 && <Button variant="outline" disabled={dirty || busy} onClick={() => setDeleting(true)}>Delete organization</Button>}
      </div>
      {isAdmin && <p className="muted relationship-help"><Link className="text-link" to={`/testimonials?organization=${record.id}`}>View linked testimonials</Link></p>}
      <p className="muted relationship-help">{referenced} {referenced === 1 ? 'project uses' : 'projects use'} this organization.
        {referenced > 0 && ' Remove those associations before deletion.'}</p>
    </CardContent></Card>}
    {deleting && <ConfirmAction title="Permanently delete this organization?" label="Delete permanently" destructive
      onClose={() => setDeleting(false)} onConfirm={() => void remove()}><p>Its logo stays in the Media Library.</p></ConfirmAction>}
    {blocker.state === 'blocked' && <ConfirmAction title={busy ? 'Work in progress' : 'Discard unsaved changes?'}
      label="Discard and leave" disabled={busy} onClose={blocker.reset} onConfirm={blocker.proceed}>
      <p>{busy ? 'Wait for the current upload or save to finish.' : 'Changes since your last save will be lost.'}</p>
    </ConfirmAction>}
  </>
}
