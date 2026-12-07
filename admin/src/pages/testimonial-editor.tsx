import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useBeforeUnload, useBlocker, useNavigate, useParams } from 'react-router'
import { ArrowLeft, Save } from 'lucide-react'
import { ConfirmAction, PublicationControls, Requirements } from '@/components/publication-controls'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import type { TablesInsert } from '@/lib/database.types'
import type { PublicationStatus } from '@/lib/publication'
import type { AdminClient } from '@/lib/supabase'
import { placements, readTestimonialAssociations } from '@/testimonials/queries'
import type { Testimonial } from '@/testimonials/queries'

const defaults = {
  display_name: '', subtitle_en: '', subtitle_fr: '', quote_en: '', quote_fr: '',
  original_language: '', project_id: '', organization_id: '', placement: 'general',
  is_featured: false, permission_to_publish: false,
}
type Fields = typeof defaults
type Associations = Awaited<ReturnType<typeof readTestimonialAssociations>>

function fields(record: Testimonial | null): Fields {
  if (!record) return defaults
  return {
    display_name: record.display_name ?? '', subtitle_en: record.subtitle_en ?? '', subtitle_fr: record.subtitle_fr ?? '',
    quote_en: record.quote_en ?? '', quote_fr: record.quote_fr ?? '', original_language: record.original_language ?? '',
    project_id: record.project_id ?? '', organization_id: record.organization_id ?? '', placement: record.placement,
    is_featured: record.is_featured, permission_to_publish: record.permission_to_publish,
  }
}

function requirements(content: Fields) {
  return [
    { label: 'Client display name', met: Boolean(content.display_name.trim()) },
    { label: 'Original language', met: content.original_language === 'en' || content.original_language === 'fr' },
    { label: 'English testimonial', met: Boolean(content.quote_en.trim()) },
    { label: 'French testimonial', met: Boolean(content.quote_fr.trim()) },
    { label: 'Permission to publish', met: content.permission_to_publish },
  ]
}

export default function TestimonialEditor({ client, isAdmin }: { client: AdminClient; isAdmin: boolean }) {
  const { id } = useParams()
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ id: string; attempt: number; data: Testimonial | 'error' | null }>()
  const valid = !id || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
  const result = loaded && loaded.id === id && loaded.attempt === attempt ? loaded : undefined

  useEffect(() => {
    if (!id || !valid) return
    const controller = new AbortController()
    void client.from('testimonials').select().eq('id', id)
      .abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).maybeSingle().then(response => {
        if (!controller.signal.aborted) setLoaded({ id, attempt, data: response.error ? 'error' : response.data })
      })
    return () => controller.abort()
  }, [client, id, attempt, valid])

  if (!id || (result?.data && result.data !== 'error')) {
    return <Editor key={id ?? 'new'} client={client} isAdmin={isAdmin} initial={result?.data && result.data !== 'error' ? result.data : null} />
  }
  return <section className="page-intro">
    <Link to="/testimonials" className="editor-back project-title-link"><ArrowLeft size={16} /> Testimonials</Link>
    <h1>{!valid || result?.data === null ? 'Testimonial not found' : 'Edit testimonial'}</h1>
    {valid && !result && <p role="status">Loading testimonial…</p>}
    {result?.data === 'error' && <div role="alert"><p>Could not load the testimonial.</p>
      <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div>}
  </section>
}

function Editor({ client, isAdmin, initial }: { client: AdminClient; isAdmin: boolean; initial: Testimonial | null }) {
  const navigate = useNavigate()
  const [record, setRecord] = useState(initial)
  const [form, setForm] = useState(() => fields(initial))
  const [language, setLanguage] = useState<'en' | 'fr'>(initial?.original_language === 'fr' ? 'fr' : 'en')
  const [associations, setAssociations] = useState<Associations | 'error' | null>(null)
  const [optionsAttempt, setOptionsAttempt] = useState(0)
  const [visibility, setVisibility] = useState<{ key: string; data: boolean | 'error' }>()
  const [visibilityAttempt, setVisibilityAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const pending = useRef(false)
  const leaving = useRef(false)
  const original = fields(record)
  const dirty = (Object.keys(form) as (keyof Fields)[]).some(key => form[key] !== original[key])
  const status = record?.status ?? 'draft'
  const id = record?.id
  const visibilityKey = (record?.updated_at ?? '') + ':' + visibilityAttempt
  const publicState = visibility?.key === visibilityKey ? visibility.data : undefined
  const checks = requirements(original)
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    !leaving.current && (dirty || saving) && currentLocation.pathname !== nextLocation.pathname)
  useBeforeUnload(event => { if (dirty || saving) { event.preventDefault(); event.returnValue = '' } })

  useEffect(() => {
    const controller = new AbortController()
    void readTestimonialAssociations(client, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(
      data => { if (!controller.signal.aborted) setAssociations(data) },
      () => { if (!controller.signal.aborted) setAssociations('error') },
    )
    return () => controller.abort()
  }, [client, optionsAttempt])

  useEffect(() => {
    if (!id || status !== 'published') return
    const controller = new AbortController()
    void client.from('public_testimonials').select('id').eq('id', id)
      .abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).maybeSingle().then(response => {
        if (!controller.signal.aborted) setVisibility({ key: visibilityKey, data: response.error ? 'error' : Boolean(response.data) })
      })
    return () => controller.abort()
  }, [client, id, status, visibilityKey])

  function change<Key extends keyof Fields>(name: Key, value: Fields[Key]) {
    setForm(previous => ({ ...previous, [name]: value }))
    setNotice('')
    setError('')
  }

  async function mutate(action: 'save' | 'delete' | PublicationStatus) {
    if (pending.current || (action !== 'save' && (!record || dirty))) return
    if (action === 'delete' && (!isAdmin || status === 'published')) return
    if (action === 'published' && !checks.every(item => item.met)) return
    if (action === 'save' && status === 'published' && requirements(form).some(item => !item.met)) {
      setNotice('')
      setError('Published testimonials require both quotes, a display name, an original language and permission. Discard these edits and return the testimonial to draft before removing any requirement.')
      return
    }
    setDeleting(false)
    pending.current = true
    setSaving(true)
    setError('')
    setNotice('')
    const signal = AbortSignal.timeout(10000)
    try {
      if (action === 'delete') {
        if (!record) return
        const result = await client.from('testimonials').delete().eq('id', record.id)
          .eq('updated_at', record.updated_at).neq('status', 'published').select('id').abortSignal(signal).maybeSingle()
        if (result.error) throw result.error
        if (!result.data) { setError('This testimonial changed or is no longer available. Reopen it before deleting.'); return }
        leaving.current = true
        void navigate('/testimonials', { replace: true })
        return
      }
      const values: TablesInsert<'testimonials'> = action === 'save' ? {
        ...form, display_name: form.display_name.trim() || null, subtitle_en: form.subtitle_en.trim() || null,
        subtitle_fr: form.subtitle_fr.trim() || null, quote_en: form.quote_en || null, quote_fr: form.quote_fr || null,
        project_id: form.project_id || null, organization_id: form.organization_id || null, original_language: form.original_language || null,
      } : { status: action }
      const response = await (record ? client.from('testimonials').update(values).eq('id', record.id).eq('updated_at', record.updated_at) :
        client.from('testimonials').insert(values)).select().abortSignal(signal).maybeSingle()
      if (response.error?.code === '23514') { setError('Check the required bilingual text, display name, original language and permission.'); return }
      if (response.error?.code === '23503') { setError('A linked project or organization is no longer available. Clear or change the link and try again.'); return }
      if (response.error) throw response.error
      if (!response.data) { setError('This testimonial changed in another session. Copy your edits before reopening it.'); return }
      if (!record) {
        leaving.current = true
        void navigate('/testimonials/' + response.data.id, { replace: true })
        return
      }
      setRecord(response.data)
      setForm(fields(response.data))
      setNotice(action === 'save' ? 'Changes saved.' : action === 'published' ? 'Testimonial published.' :
        action === 'archived' ? 'Testimonial archived.' : 'Testimonial returned to draft.')
    } catch {
      setError(action === 'delete' ? 'Could not delete the testimonial. Try again.' :
        action === 'save' ? 'Could not save the testimonial. Try again.' : 'Could not change publication status. Try again.')
    } finally { pending.current = false; setSaving(false) }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    void mutate('save')
  }

  const label = language === 'en' ? 'English' : 'French'
  const quoteType = !form.original_language ? '' : language === form.original_language ? 'Original wording' : 'Translation'
  const [projects, organizations] = associations && associations !== 'error' ? associations : [[], []]

  return <>
    <Link to="/testimonials" className="editor-back project-title-link"><ArrowLeft size={16} /> Testimonials</Link>
    <form className="taxonomy-editor" onSubmit={save}>
      <div className="page-intro project-editor-heading">
        <div><h1>{record ? record.display_name || 'Untitled testimonial' : 'New testimonial'}</h1>
          <Badge variant="outline" className="project-status">{status}</Badge>
          {status === 'published' && typeof publicState === 'boolean' && <Badge variant="outline">{publicState ? 'Public' : 'Hidden by a linked record'}</Badge>}
        </div>
        <div className="editor-actions">{dirty && <span className="muted">Unsaved changes</span>}
          <Button type="submit" disabled={saving || Boolean(record && !dirty)}><Save />{saving ? 'Working…' : record ? 'Save changes' : 'Create draft'}</Button>
        </div>
      </div>
      {status === 'published' && publicState === false && <p className="editor-feedback">This testimonial stays hidden while a linked project or organization is private.</p>}
      {status === 'published' && publicState === 'error' && <div role="alert" className="editor-feedback">
        <p>Could not check effective public visibility.</p><Button type="button" variant="outline" onClick={() => setVisibilityAttempt(value => value + 1)}>Retry visibility</Button>
      </div>}
      {record?.published_at && <p className="muted relationship-help">Last published <time dateTime={record.published_at}>{new Date(record.published_at).toLocaleString('en-CA')}</time></p>}
      {error && <p role="alert" className="editor-feedback form-error">{error}</p>}
      {notice && <p role="status" className="editor-feedback">{notice}</p>}
      <fieldset disabled={saving} className="editor-panels">
        <Card><CardContent><h2>Client and placement</h2>
          <div className="editor-fields">
            <label className="field">Client display name<Input value={form.display_name} onChange={event => change('display_name', event.target.value)} /></label>
            <label className="field"><span id="original-language-label">Original language</span>
              <select aria-labelledby="original-language-label" value={form.original_language} onChange={event => change('original_language', event.target.value)}>
                <option value="">Choose a language</option><option value="en">English</option><option value="fr">French</option>
              </select></label>
            <label className="field"><span id="website-placement-label">Website placement</span>
              <select aria-labelledby="website-placement-label" value={form.placement} onChange={event => change('placement', event.target.value)}>
                {Object.entries(placements).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
              </select></label>
            <label className="editor-date-toggle"><input type="checkbox" checked={form.is_featured}
              onChange={event => change('is_featured', event.target.checked)} /> Include on the homepage</label>
          </div>
        </CardContent></Card>
        <Card><CardContent>
          <div className="editor-section-heading"><h2>Bilingual testimonial</h2>
            <div className="project-view-controls" role="group" aria-label="Testimonial language">
              <Button type="button" variant={language === 'en' ? 'secondary' : 'ghost'} aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>English</Button>
              <Button type="button" variant={language === 'fr' ? 'secondary' : 'ghost'} aria-pressed={language === 'fr'} onClick={() => setLanguage('fr')}>French</Button>
            </div></div>
          <div className="editor-copy">
            <label className="field">{label} subtitle<Input lang={language} value={form[`subtitle_${language}`]}
              onChange={event => change(`subtitle_${language}`, event.target.value)} /></label>
            <label className="field" htmlFor="testimonial-quote">{label} testimonial</label>
            {quoteType && <p id="testimonial-wording" className="muted">{quoteType}</p>}
            <textarea id="testimonial-quote" lang={language} aria-describedby={quoteType ? 'testimonial-wording' : undefined} rows={5}
              value={form[`quote_${language}`]} onChange={event => change(`quote_${language}`, event.target.value)} />
          </div>
        </CardContent></Card>
        <Card><CardContent><h2>Optional associations</h2>
          <p className="muted relationship-help">If you link a project or organization, the testimonial stays private whenever either linked record is private.</p>
          {associations === 'error' && <div role="alert"><p>Could not load the association options.</p>
            <Button type="button" variant="outline" onClick={() => { setAssociations(null); setOptionsAttempt(value => value + 1) }}>Retry options</Button></div>}
          {associations === null && <p className="muted relationship-help">Loading association options…</p>}
          <div className="editor-fields">
            <label className="field"><span id="testimonial-project-label">Project</span>
              <select aria-labelledby="testimonial-project-label" value={form.project_id} disabled={!projects.length} onChange={event => change('project_id', event.target.value)}>
                <option value="">No project</option>{projects.map(item => <option key={item.id} value={item.id}>{item.title_en || item.title_fr || item.slug || 'Untitled project'}</option>)}
              </select></label>
            <label className="field"><span id="testimonial-organization-label">Organization</span>
              <select aria-labelledby="testimonial-organization-label" value={form.organization_id} disabled={!organizations.length} onChange={event => change('organization_id', event.target.value)}>
                <option value="">No organization</option>{organizations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select></label>
          </div>
        </CardContent></Card>
        <Card><CardContent><h2>Permission</h2>
          <label className="editor-date-toggle relationship-help"><input type="checkbox" checked={form.permission_to_publish}
            onChange={event => change('permission_to_publish', event.target.checked)} /> The client gave permission to publish this testimonial</label>
          <p className="muted relationship-help">Use the approved public display name and copy. Keep private contact details and consent records outside the testimonial.</p>
        </CardContent></Card>
      </fieldset>
    </form>
    <Card className="publication-panel taxonomy-editor"><CardContent>
      <h2>Publishing readiness</h2>
      <p className="muted">Required in the saved testimonial</p>
      <Requirements items={checks} />
      {record ? <PublicationControls subject="testimonial" status={status} ready={checks.every(item => item.met)} dirty={dirty} busy={saving}
        onChange={next => void mutate(next)} /> : <p className="muted">Create the draft to enable publication actions.</p>}
    </CardContent></Card>
    {record && isAdmin && <Card className="publication-panel taxonomy-editor"><CardContent>
      <div className="editor-section-heading"><h2>Permanent deletion</h2>
        {status !== 'published' && <Button variant="outline" disabled={dirty || saving} onClick={() => setDeleting(true)}>Delete testimonial</Button>}
      </div>
      {status === 'published' && <p className="muted">Return this testimonial to draft or archive it before deleting.</p>}
    </CardContent></Card>}
    {deleting && <ConfirmAction title="Permanently delete this testimonial?" label="Delete permanently" destructive
      onClose={() => setDeleting(false)} onConfirm={() => void mutate('delete')}><p>Any linked project or organization is kept.</p></ConfirmAction>}
    {blocker.state === 'blocked' && <ConfirmAction title={saving ? 'Save in progress' : 'Discard unsaved changes?'}
      label="Discard and leave" disabled={saving} onClose={blocker.reset} onConfirm={blocker.proceed}>
      <p>{saving ? 'Wait for the save to finish before leaving.' : 'Changes since your last save will be lost.'}</p>
    </ConfirmAction>}
  </>
}
