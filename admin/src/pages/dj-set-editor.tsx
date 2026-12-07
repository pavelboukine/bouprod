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
import { MediaPicker } from '@/media/media-picker'
import { UploadQueue } from '@/media/upload-queue'
import { djSetIsPublic, djSetQuery, djSetSelection } from '@/music/queries'
import type { DJSet } from '@/music/queries'
import { SetThumbnail, VideoPreview } from '@/music/video-preview'
import { descriptionForLanguage, parseYouTubeUrl, youtubeUrls } from '@/music/youtube'
import { readProjectSelectOptions } from './project-queries'

const empty = {
  title: '', artist_name: 'Boukine', youtube: '', description_en: '', description_fr: '',
  recording_date: '', recording_location: '', genre: '', project_id: '', is_featured: false,
}
type Fields = typeof empty

function fields(set: DJSet | null): Fields {
  if (!set) return empty
  return {
    title: set.title ?? '', artist_name: set.artist_name ?? '',
    youtube: (set.youtube_video_id && youtubeUrls(set.youtube_video_id)?.watch) || '',
    description_en: set.description_en ?? '', description_fr: set.description_fr ?? '',
    recording_date: set.recording_date ?? '', recording_location: set.recording_location ?? '',
    genre: set.genre ?? '', project_id: set.project_id ?? '', is_featured: set.is_featured,
  }
}

function requirements(form: Fields, id: string | null) {
  return [
    { label: 'Set title', met: Boolean(form.title.trim()) },
    { label: 'Artist name', met: Boolean(form.artist_name.trim()) },
    { label: 'Valid YouTube video link', met: Boolean(id) },
  ]
}

export default function DJSetEditor({ client, isAdmin }: { client: AdminClient; isAdmin: boolean }) {
  const { id } = useParams()
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ id: string; attempt: number; data: DJSet | 'error' | null }>()
  const valid = !id || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
  const result = loaded && loaded.id === id && loaded.attempt === attempt ? loaded : undefined

  useEffect(() => {
    if (!id || !valid) return
    const controller = new AbortController()
    void djSetQuery(client).eq('id', id).abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]))
      .maybeSingle().then(response => {
        if (!controller.signal.aborted) setLoaded({ id, attempt, data: response.error ? 'error' : response.data })
      })
    return () => controller.abort()
  }, [client, id, attempt, valid])

  if (!id || (result?.data && result.data !== 'error')) {
    return <Editor key={id ?? 'new'} client={client} isAdmin={isAdmin} initial={result?.data && result.data !== 'error' ? result.data : null} />
  }
  return <section className="page-intro">
    <Link to="/music" className="editor-back project-title-link"><ArrowLeft size={16} /> Music</Link>
    <h1>{!valid || result?.data === null ? 'DJ set not found' : 'Edit DJ set'}</h1>
    {valid && !result && <p role="status">Loading DJ set…</p>}
    {result?.data === 'error' && <div role="alert"><p>Could not load the DJ set.</p>
      <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div>}
  </section>
}

function Editor({ client, isAdmin, initial }: { client: AdminClient; isAdmin: boolean; initial: DJSet | null }) {
  const navigate = useNavigate()
  const [record, setRecord] = useState(initial)
  const [form, setForm] = useState(() => fields(initial))
  const [thumbnail, setThumbnail] = useState<DJSet['thumbnail']>(initial?.thumbnail ?? null)
  const [language, setLanguage] = useState<'en' | 'fr'>('en')
  const [projects, setProjects] = useState<Awaited<ReturnType<typeof readProjectSelectOptions>> | 'error' | null>(null)
  const [optionsAttempt, setOptionsAttempt] = useState(0)
  const [picker, setPicker] = useState(false)
  const [uploadActive, setUploadActive] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [videoError, setVideoError] = useState('')
  const pending = useRef(false)
  const leaving = useRef(false)
  const original = fields(record)
  const dirty = (Object.keys(form) as (keyof Fields)[]).some(key => form[key] !== original[key]) ||
    thumbnail?.id !== record?.thumbnail?.id
  const status = record?.status ?? 'draft'
  const busy = saving || uploadActive
  const videoId = parseYouTubeUrl(form.youtube)
  const checks = requirements(original, record?.youtube_video_id ?? null)
  const publicSet = record ? djSetIsPublic(record) : false
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    !leaving.current && (dirty || busy) && currentLocation.pathname !== nextLocation.pathname)
  useBeforeUnload(event => { if (dirty || busy) { event.preventDefault(); event.returnValue = '' } })

  useEffect(() => {
    const controller = new AbortController()
    void readProjectSelectOptions(client, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(
      data => { if (!controller.signal.aborted) setProjects(data) },
      () => { if (!controller.signal.aborted) setProjects('error') },
    )
    return () => controller.abort()
  }, [client, optionsAttempt])

  function change<Key extends keyof Fields>(name: Key, value: Fields[Key]) {
    setForm(previous => ({ ...previous, [name]: value }))
    setNotice('')
    setError('')
    if (name === 'youtube') setVideoError('')
  }

  function chooseThumbnail(value: DJSet['thumbnail']) {
    setThumbnail(value)
    setNotice('')
    setError('')
  }

  async function mutate(action: 'save' | 'delete' | PublicationStatus) {
    if (pending.current || busy || (action !== 'save' && (!record || dirty))) return
    if (action === 'delete' && (!isAdmin || status === 'published')) return
    if (action === 'published' && !checks.every(item => item.met)) return
    if (action === 'save') {
      setNotice('')
      if (form.youtube.trim() && !videoId) {
        setVideoError('Enter a supported YouTube video URL.')
        return
      }
      if (status === 'published' && requirements(form, videoId).some(item => !item.met)) {
        setError('Published sets require a title, artist name and YouTube video. Discard these edits and return the set to draft before removing any requirement.')
        return
      }
    }
    setDeleting(false)
    pending.current = true
    setSaving(true)
    setError('')
    setNotice('')
    setVideoError('')
    const signal = AbortSignal.timeout(10000)
    try {
      if (action === 'delete') {
        if (!record) return
        const result = await client.from('dj_sets').delete().eq('id', record.id)
          .eq('updated_at', record.updated_at).neq('status', 'published').select('id').abortSignal(signal).maybeSingle()
        if (result.error) throw result.error
        if (!result.data) { setError('This DJ set changed or is no longer available. Reopen it before deleting.'); return }
        leaving.current = true
        void navigate('/music', { replace: true })
        return
      }
      const values: TablesInsert<'dj_sets'> = action === 'save' ? {
        title: form.title.trim() || null, artist_name: form.artist_name.trim() || null, youtube_video_id: videoId,
        description_en: form.description_en.trim() || null, description_fr: form.description_fr.trim() || null,
        recording_date: form.recording_date || null, recording_location: form.recording_location.trim() || null,
        genre: form.genre.trim() || null, project_id: form.project_id || null, is_featured: form.is_featured, thumbnail_asset_id: thumbnail?.id ?? null,
      } : { status: action }
      const response = await (record ? client.from('dj_sets').update(values).eq('id', record.id).eq('updated_at', record.updated_at) :
        client.from('dj_sets').insert(values)).select(djSetSelection).abortSignal(signal).maybeSingle()
      if (response.error?.code === '23505') { setVideoError('This YouTube video is already used by another DJ set.'); return }
      if (response.error?.code === '23514') { setError('Check the title, artist name, video link and selected thumbnail.'); return }
      if (response.error?.code === '23503') { setError('A selected project or thumbnail is no longer available. Change the selection and try again.'); return }
      if (response.error) throw response.error
      if (!response.data) { setError('This DJ set changed in another session. Copy your edits before reopening it.'); return }
      if (!record) {
        leaving.current = true
        void navigate('/music/' + response.data.id, { replace: true })
        return
      }
      setRecord(response.data)
      setForm(fields(response.data))
      setThumbnail(response.data.thumbnail)
      setNotice(action === 'save' ? 'Changes saved.' : action === 'published' ? 'DJ set published.' :
        action === 'archived' ? 'DJ set archived.' : 'DJ set returned to draft.')
    } catch {
      setError(action === 'delete' ? 'Could not delete the DJ set. Try again.' :
        action === 'save' ? 'Could not save the DJ set. Try again.' : 'Could not change publication status. Try again.')
    } finally { pending.current = false; setSaving(false) }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    void mutate('save')
  }

  const fallback = descriptionForLanguage(form, language)
  const description = `description_${language}` as const

  return <>
    <Link to="/music" className="editor-back project-title-link"><ArrowLeft size={16} /> Music</Link>
    <form className="taxonomy-editor" noValidate onSubmit={save}>
      <div className="page-intro project-editor-heading">
        <div><h1>{record ? record.title || 'Untitled DJ set' : 'New DJ set'}</h1>
          <div className="project-badges"><Badge variant="outline" className="project-status">{status}</Badge>
            {status === 'published' && <Badge variant="outline">{publicSet ? 'Public' : 'Hidden by project'}</Badge>}</div>
        </div>
        <div className="editor-actions">{dirty && <span className="muted">Unsaved changes</span>}
          <Button type="submit" disabled={busy || Boolean(record && !dirty)}><Save />{saving ? 'Working…' : record ? 'Save changes' : 'Create draft'}</Button>
        </div>
      </div>
      {status === 'published' && !publicSet && <p className="editor-feedback">This DJ set stays hidden while its associated project is private.</p>}
      {record?.published_at && <p className="muted relationship-help">Last published <time dateTime={record.published_at}>{new Date(record.published_at).toLocaleString('en-CA')}</time></p>}
      {error && <p role="alert" className="editor-feedback form-error">{error}</p>}
      {notice && <p role="status" className="editor-feedback">{notice}</p>}
      <fieldset disabled={saving} className="editor-panels">
        <Card><CardContent>
          <label className="field"><span>YouTube video URL</span><Input type="url" value={form.youtube} placeholder="https://www.youtube.com/watch?v=…"
            aria-invalid={Boolean(videoError)} aria-describedby={videoError ? 'youtube-validation' : undefined} onChange={event => change('youtube', event.target.value)} /></label>
          {videoError && <p role="alert" id="youtube-validation" className="form-error relationship-help">{videoError}</p>}
          <div className="editor-fields">
            <label className="field">Set title<Input value={form.title} onChange={event => change('title', event.target.value)} /></label>
            <label className="field">Artist name<Input value={form.artist_name} onChange={event => change('artist_name', event.target.value)} /></label>
          </div>
          {videoId && <VideoPreview key={videoId} client={client} videoId={videoId} title={form.title} thumbnail={thumbnail} />}
        </CardContent></Card>
        <Card><CardContent><details className="editor-advanced">
          <summary>Optional set details</summary>
          <div className="editor-fields">
            <label className="field">Recording date<Input type="date" value={form.recording_date} onChange={event => change('recording_date', event.target.value)} /></label>
            <label className="field">Recording location<Input value={form.recording_location} onChange={event => change('recording_location', event.target.value)} /></label>
            <label className="field">Music style or genre<Input value={form.genre} onChange={event => change('genre', event.target.value)} /></label>
            <label className="field"><span id="music-project-label">Associated project</span>
              <select aria-labelledby="music-project-label" value={form.project_id} disabled={!Array.isArray(projects) || !projects.length}
                onChange={event => change('project_id', event.target.value)}>
                <option value="">No project</option>
                {Array.isArray(projects) && projects.map(project => <option key={project.id} value={project.id}>
                  {project.title_en || project.title_fr || project.slug || 'Untitled project'}</option>)}
              </select></label>
          </div>
          {projects === 'error' && <div role="alert"><p>Could not load project options.</p>
            <Button type="button" variant="outline" onClick={() => { setProjects(null); setOptionsAttempt(value => value + 1) }}>Retry options</Button></div>}
          <p className="muted relationship-help">When linked, the set stays private whenever its project is private.</p>
          <div className="editor-copy">
            <div className="editor-section-heading"><h2>Description</h2>
              <div className="project-view-controls" role="group" aria-label="Description language">
                <Button type="button" variant={language === 'en' ? 'secondary' : 'ghost'} aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>English</Button>
                <Button type="button" variant={language === 'fr' ? 'secondary' : 'ghost'} aria-pressed={language === 'fr'} onClick={() => setLanguage('fr')}>French</Button>
              </div></div>
            <label className="field">{language === 'en' ? 'English description' : 'French description'}
              <textarea lang={language} rows={4} value={form[description]} onChange={event => change(description, event.target.value)} /></label>
            {fallback.text && fallback.language !== language && <p className="muted">The public page falls back to the {fallback.language === 'en' ? 'English' : 'French'} description.</p>}
          </div>
        </details></CardContent></Card>
        <Card><CardContent>
          <label className="editor-date-toggle"><input type="checkbox" checked={form.is_featured}
            onChange={event => change('is_featured', event.target.checked)} /> Feature in Music</label>
        </CardContent></Card>
      </fieldset>
    </form>
    <Card className="publication-panel taxonomy-editor"><CardContent><details className="editor-advanced">
      <summary>Custom thumbnail</summary>
      <p className="muted relationship-help">The set uses its YouTube thumbnail by default. Save the DJ set to apply a custom image.</p>
      {thumbnail && <div className="music-custom-preview"><SetThumbnail client={client} thumbnail={thumbnail} videoId={videoId} /></div>}
      <div className="editor-actions relationship-help">
        <Button variant="outline" disabled={busy} onClick={() => setPicker(true)}>Select thumbnail from Media Library</Button>
        {thumbnail && <Button variant="ghost" disabled={busy} onClick={() => chooseThumbnail(null)}>Clear custom thumbnail</Button>}
      </div>
      <UploadQueue client={client} imagePurpose="thumbnail" disabled={saving} onActivityChange={setUploadActive} attach={async asset => chooseThumbnail(asset)} />
    </details></CardContent></Card>
    {picker && <MediaPicker client={client} cover thumbnail associated={new Set()} currentCover={thumbnail?.id}
      onClose={() => setPicker(false)} onSelect={async assets => chooseThumbnail(assets[0])} />}
    <Card className="publication-panel taxonomy-editor"><CardContent>
      <h2>Publishing readiness</h2><p className="muted">Required in the saved DJ set</p>
      <Requirements items={checks} />
      {record ? <PublicationControls subject="DJ set" status={status} ready={checks.every(item => item.met)} dirty={dirty} busy={busy}
        onChange={next => void mutate(next)} /> : <p className="muted">Create the draft to enable publication actions.</p>}
    </CardContent></Card>
    {record && isAdmin && <Card className="publication-panel taxonomy-editor"><CardContent>
      <div className="editor-section-heading"><h2>Permanent deletion</h2>
        {status !== 'published' && <Button variant="outline" disabled={dirty || busy} onClick={() => setDeleting(true)}>Delete DJ set</Button>}
      </div>
      {status === 'published' && <p className="muted">Return this DJ set to draft or archive it before deleting.</p>}
    </CardContent></Card>}
    {deleting && <ConfirmAction title="Permanently delete this DJ set?" label="Delete permanently" destructive
      onClose={() => setDeleting(false)} onConfirm={() => void mutate('delete')}><p>The project and thumbnail stay in the library.</p></ConfirmAction>}
    {blocker.state === 'blocked' && <ConfirmAction title={busy ? 'Work in progress' : 'Discard unsaved changes?'}
      label="Discard and leave" disabled={busy} onClose={blocker.reset} onConfirm={blocker.proceed}>
      <p>{busy ? 'Wait for the current upload or save to finish.' : 'Changes since your last save will be lost.'}</p>
    </ConfirmAction>}
  </>
}
