import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useBeforeUnload, useBlocker, useNavigate, useParams } from 'react-router'
import { ArrowLeft, Save } from 'lucide-react'
import { RelatedProjects } from '@/capabilities/related-projects'
import { capabilityQuery, capabilitySelection, placementLabels } from '@/capabilities/queries'
import type { Capability } from '@/capabilities/queries'
import { ConfirmAction, PublicationControls, Requirements } from '@/components/publication-controls'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import type { TablesInsert } from '@/lib/database.types'
import { publicationRequirements } from '@/lib/publication'
import type { PublicationStatus } from '@/lib/publication'
import type { AdminClient } from '@/lib/supabase'
import { AssetPreview } from '@/media/asset-preview'
import { MediaPicker } from '@/media/media-picker'
import { UploadQueue } from '@/media/upload-queue'

const empty = { title_en: '', title_fr: '', description_en: '', description_fr: '', placement: 'production' }
type Fields = typeof empty

function fields(record: Capability | null): Fields {
  if (!record) return empty
  return {
    title_en: record.title_en ?? '', title_fr: record.title_fr ?? '',
    description_en: record.description_en ?? '', description_fr: record.description_fr ?? '', placement: record.placement,
  }
}

function requirements(content: Fields) {
  return [...publicationRequirements(content), { label: 'Website placement', met: Object.hasOwn(placementLabels, content.placement) }]
}

export default function CapabilityEditor({ client, isAdmin }: { client: AdminClient; isAdmin: boolean }) {
  const { id } = useParams()
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ id: string; attempt: number; data: Capability | 'error' | null }>()
  const valid = !id || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
  const result = loaded && loaded.id === id && loaded.attempt === attempt ? loaded : undefined

  useEffect(() => {
    if (!id || !valid) return
    const controller = new AbortController()
    void capabilityQuery(client).eq('id', id).abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]))
      .maybeSingle().then(response => {
        if (!controller.signal.aborted) setLoaded({ id, attempt, data: response.error ? 'error' : response.data })
      })
    return () => controller.abort()
  }, [client, id, attempt, valid])

  if (!id || (result?.data && result.data !== 'error')) {
    return <Editor key={id ?? 'new'} client={client} isAdmin={isAdmin} initial={result?.data && result.data !== 'error' ? result.data : null} />
  }
  return <section className="page-intro">
    <Link to="/capabilities" className="editor-back project-title-link"><ArrowLeft size={16} /> Capabilities</Link>
    <h1>{!valid || result?.data === null ? 'Capability not found' : 'Edit capability'}</h1>
    {valid && !result && <p role="status">Loading capability…</p>}
    {result?.data === 'error' && <div role="alert"><p>Could not load the capability.</p>
      <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div>}
  </section>
}

function Editor({ client, isAdmin, initial }: { client: AdminClient; isAdmin: boolean; initial: Capability | null }) {
  const navigate = useNavigate()
  const [record, setRecord] = useState(initial)
  const [form, setForm] = useState(() => fields(initial))
  const [cover, setCover] = useState<Capability['cover']>(initial?.cover ?? null)
  const [language, setLanguage] = useState<'en' | 'fr'>('en')
  const [picker, setPicker] = useState(false)
  const [uploadActive, setUploadActive] = useState(false)
  const [linksActive, setLinksActive] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const pending = useRef(false)
  const leaving = useRef(false)
  const original = fields(record)
  const dirty = (Object.keys(form) as (keyof Fields)[]).some(key => form[key] !== original[key]) || (cover?.id ?? null) !== (record?.cover_asset_id ?? null)
  const status = record?.status ?? 'draft'
  const busy = saving || uploadActive || linksActive
  const checks = requirements(original)
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    !leaving.current && (dirty || busy) && currentLocation.pathname !== nextLocation.pathname)
  useBeforeUnload(event => { if (dirty || busy) { event.preventDefault(); event.returnValue = '' } })

  function change<Key extends keyof Fields>(name: Key, value: Fields[Key]) {
    setForm(previous => ({ ...previous, [name]: value }))
    setNotice('')
    setError('')
  }

  function chooseCover(value: Capability['cover']) {
    setCover(value)
    setNotice('')
    setError('')
  }

  async function mutate(action: 'save' | 'delete' | PublicationStatus) {
    if (pending.current || busy || (action !== 'save' && (!record || dirty))) return
    if (action === 'delete' && (!isAdmin || status === 'published')) return
    if (action === 'published' && !checks.every(item => item.met)) return
    if (action === 'save' && status === 'published' && requirements(form).some(item => !item.met)) {
      setError('Published capabilities require both titles and descriptions and a valid placement. Discard these edits and return the capability to draft before removing any requirement.')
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
        const result = await client.from('capabilities').delete().eq('id', record.id)
          .eq('updated_at', record.updated_at).neq('status', 'published').select('id').abortSignal(signal).maybeSingle()
        if (result.error) throw result.error
        if (!result.data) { setError('This capability changed or is no longer available. Reopen it before deleting.'); return }
        leaving.current = true
        void navigate('/capabilities', { replace: true })
        return
      }
      const values: TablesInsert<'capabilities'> = action === 'save' ? {
        title_en: form.title_en.trim() || null, title_fr: form.title_fr.trim() || null,
        description_en: form.description_en.trim() || null, description_fr: form.description_fr.trim() || null,
        placement: form.placement, cover_asset_id: cover?.id ?? null,
      } : { status: action }
      const response = await (record ? client.from('capabilities').update(values).eq('id', record.id).eq('updated_at', record.updated_at) :
        client.from('capabilities').insert(values)).select(capabilitySelection).abortSignal(signal).maybeSingle()
      if (response.error?.code === '23514') { setError('Check the bilingual copy, placement and selected cover image.'); return }
      if (response.error?.code === '23503') { setError('The selected cover image is no longer available. Clear it or select another image.'); return }
      if (response.error) throw response.error
      if (!response.data) { setError('This capability changed in another session. Copy your edits before reopening it.'); return }
      if (!record) {
        leaving.current = true
        void navigate('/capabilities/' + response.data.id, { replace: true })
        return
      }
      setRecord(response.data)
      setForm(fields(response.data))
      setCover(response.data.cover)
      setNotice(action === 'save' ? 'Changes saved.' : action === 'published' ? 'Capability published.' :
        action === 'archived' ? 'Capability archived.' : 'Capability returned to draft.')
    } catch {
      setError(action === 'delete' ? 'Could not delete the capability. Try again.' :
        action === 'save' ? 'Could not save the capability. Try again.' : 'Could not change publication status. Try again.')
    } finally { pending.current = false; setSaving(false) }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    void mutate('save')
  }

  const title = `title_${language}` as const
  const description = `description_${language}` as const
  const label = language === 'en' ? 'English' : 'French'

  return <>
    <Link to="/capabilities" className="editor-back project-title-link"><ArrowLeft size={16} /> Capabilities</Link>
    <form className="taxonomy-editor" onSubmit={save}>
      <div className="page-intro project-editor-heading">
        <div><h1>{record ? record.title_en || record.title_fr || 'Untitled capability' : 'New capability'}</h1>
          <Badge variant="outline" className="project-status">{status}</Badge></div>
        <div className="editor-actions">{dirty && <span className="muted">Unsaved changes</span>}
          <Button type="submit" disabled={busy || Boolean(record && !dirty)}><Save />{saving ? 'Working…' : record ? 'Save changes' : 'Create draft'}</Button>
        </div>
      </div>
      {record?.published_at && <p className="muted relationship-help">Last published <time dateTime={record.published_at}>{new Date(record.published_at).toLocaleString('en-CA')}</time></p>}
      {error && <p role="alert" className="editor-feedback form-error">{error}</p>}
      {notice && <p role="status" className="editor-feedback">{notice}</p>}
      <fieldset disabled={saving} className="editor-panels">
        <Card><CardContent>
          <div className="editor-section-heading"><h2>Bilingual content</h2>
            <div className="project-view-controls" role="group" aria-label="Content language">
              <Button type="button" variant={language === 'en' ? 'secondary' : 'ghost'} aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>English</Button>
              <Button type="button" variant={language === 'fr' ? 'secondary' : 'ghost'} aria-pressed={language === 'fr'} onClick={() => setLanguage('fr')}>French</Button>
            </div></div>
          <div className="editor-copy">
            <label className="field">{label} title<Input lang={language} value={form[title]} onChange={event => change(title, event.target.value)} /></label>
            <label className="field"><span id="capability-description-label">{label} description</span>
              <textarea aria-labelledby="capability-description-label" lang={language} rows={5} value={form[description]}
              onChange={event => change(description, event.target.value)} /></label>
          </div>
          <div className="editor-fields">
            <label className="field"><span id="capability-placement-label">Website placement</span>
              <select aria-labelledby="capability-placement-label" value={form.placement} onChange={event => change('placement', event.target.value)}>
                {Object.entries(placementLabels).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
              </select></label>
          </div>
        </CardContent></Card>
      </fieldset>
    </form>
    <Card className="publication-panel taxonomy-editor"><CardContent><details className="editor-advanced">
      <summary>Cover image</summary>
      <p className="muted relationship-help">Save the capability to apply a new or cleared cover.</p>
      {cover && <div className="capability-cover-preview"><AssetPreview key={cover.id} client={client} asset={cover} /></div>}
      <div className="editor-actions relationship-help">
        <Button variant="outline" disabled={busy} onClick={() => setPicker(true)}>Select cover from Media Library</Button>
        {cover && <Button variant="ghost" disabled={busy} onClick={() => chooseCover(null)}>Clear cover</Button>}
      </div>
      <UploadQueue client={client} imagePurpose="cover" disabled={saving || linksActive}
        onActivityChange={setUploadActive} attach={async asset => chooseCover(asset)} />
    </details></CardContent></Card>
    {picker && <MediaPicker client={client} cover capabilityCover associated={new Set()} currentCover={cover?.id}
      onClose={() => setPicker(false)} onSelect={async assets => chooseCover(assets[0])} />}
    {record && <RelatedProjects client={client} capability={record.id} disabled={saving || uploadActive} onActivityChange={setLinksActive} />}
    <Card className="publication-panel taxonomy-editor"><CardContent>
      <h2>Publishing readiness</h2><p className="muted">Required in the saved capability</p>
      <Requirements items={checks} />
      {record ? <PublicationControls subject="capability" status={status} ready={checks.every(item => item.met)} dirty={dirty} busy={busy}
        onChange={next => void mutate(next)} /> : <p className="muted">Create the draft to enable publication and attach related projects.</p>}
    </CardContent></Card>
    {record && isAdmin && <Card className="publication-panel taxonomy-editor"><CardContent>
      <div className="editor-section-heading"><h2>Permanent deletion</h2>
        {status !== 'published' && <Button variant="outline" disabled={dirty || busy} onClick={() => setDeleting(true)}>Delete capability</Button>}
      </div>
      {status === 'published' && <p className="muted">Return this capability to draft or archive it before deleting.</p>}
    </CardContent></Card>}
    {deleting && <ConfirmAction title="Permanently delete this capability?" label="Delete permanently" destructive
      onClose={() => setDeleting(false)} onConfirm={() => void mutate('delete')}><p>Related projects and the Media Library cover are kept.</p></ConfirmAction>}
    {blocker.state === 'blocked' && <ConfirmAction title={busy ? 'Work in progress' : 'Discard unsaved changes?'}
      label="Discard and leave" disabled={busy} onClose={blocker.reset} onConfirm={blocker.proceed}>
      <p>{busy ? 'Wait for the current upload or save to finish.' : 'Changes since your last save will be lost.'}</p>
    </ConfirmAction>}
  </>
}
