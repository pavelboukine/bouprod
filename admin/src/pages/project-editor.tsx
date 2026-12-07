import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useBeforeUnload, useBlocker, useLocation, useNavigate, useParams } from 'react-router'
import { ArrowLeft, Save } from 'lucide-react'
import { ConfirmAction, PublicationControls, Requirements, VisibilityBadge } from '@/components/publication-controls'
import { projectIsPublic, publicationRequirements } from '@/lib/publication'
import type { PublicationStatus } from '@/lib/publication'
import type { ProjectMedia as ProjectMediaData } from '@/media/project-media-query'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { slugPattern, suggestSlug } from '@/lib/content-slug'
import type { Tables, TablesUpdate } from '@/lib/database.types'
import type { AdminClient } from '@/lib/supabase'
import { ProjectOrganizations } from '@/organizations/project-organizations'
import { ProjectMedia } from '@/media/project-media'
import { fetchProjectRelationships } from './project-queries'

const emptyFields = {
  title_en: '', title_fr: '', description_en: '', description_fr: '', involvement_en: '',
  involvement_fr: '', slug: '', category_id: '', event_series_id: '', event_date: '',
  end_date: '', venue: '', location: '', attendance: '',
}
type Fields = typeof emptyFields
type Field = keyof Fields
type Issues = Partial<Record<Field, string>>
type ProjectRecord = Tables<'projects'>
type Relationships = Awaited<ReturnType<typeof fetchProjectRelationships>>
const fields = Object.keys(emptyFields) as Field[]

function toFields(project: ProjectRecord | null): Fields {
  if (!project) return emptyFields
  return Object.fromEntries(fields.map(field => [field, String(project[field] ?? '')])) as Fields
}

function projectChanges(form: Fields, original: Fields): TablesUpdate<'projects'> {
  return Object.fromEntries(fields.filter(field => form[field] !== original[field]).map(field => {
    const value = form[field].trim()
    return [field, value && field === 'attendance' ? Number(value) : value || null]
  }))
}

export default function ProjectEditor({ client, isAdmin }: { client: AdminClient; isAdmin: boolean }) {
  const { id } = useParams()
  const { search } = useLocation()
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{
    id: string | undefined
    attempt: number
    value: { project: ProjectRecord | null; relationships: Relationships } | 'missing' | 'error'
  }>()
  const value = loaded?.id === id && loaded?.attempt === attempt ? loaded.value : null

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    async function load() {
      try {
        if (id && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
          setLoaded({ id, attempt, value: 'missing' })
          return
        }
        const [relationships, project] = await Promise.all([
          fetchProjectRelationships(client, signal),
          id ? client.from('projects').select().eq('id', id).abortSignal(signal).maybeSingle() : null,
        ])
        if (project?.error) throw project.error
        if (!controller.signal.aborted) setLoaded({
          id, attempt, value: id && !project?.data ? 'missing' : { project: project?.data ?? null, relationships },
        })
      } catch {
        if (!controller.signal.aborted) setLoaded({ id, attempt, value: 'error' })
      }
    }
    void load()
    return () => controller.abort()
  }, [client, id, attempt])

  if (value && typeof value !== 'string') {
    const requestedSeries = id ? null : new URLSearchParams(search).get('series')
    return <EditorForm key={id ?? 'new:' + (requestedSeries ?? '')} client={client} project={value.project}
      relationships={value.relationships} requestedSeries={requestedSeries} isAdmin={isAdmin} />
  }

  return <section className="page-intro">
    <h1>{value === 'missing' ? 'Project not found' : id ? 'Edit project' : 'New project'}</h1>
    {value === 'missing' && <p role="alert" className="muted">This project is unavailable.</p>}
    {value === 'error' && <><p role="alert" className="form-error">The editor could not be loaded.</p>
      <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button></>}
    <p><Link className="project-title-link" to="/projects">Back to projects</Link></p>
    {!value && <p role="status" className="muted">Loading project editor…</p>}
  </section>
}

function EditorForm({ client, project, relationships, requestedSeries, isAdmin }: {
  client: AdminClient; project: ProjectRecord | null; relationships: Relationships; requestedSeries: string | null; isAdmin: boolean
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const [record, setRecord] = useState(project)
  const [options, setOptions] = useState(relationships)
  const [refreshOptions, setRefreshOptions] = useState(0)
  const [optionsError, setOptionsError] = useState(false)
  const [original, setOriginal] = useState(() => toFields(project))
  const [initialSeries] = useState(() => relationships.series.some(item => item.id === requestedSeries) ? requestedSeries! : '')
  const [form, setForm] = useState(() => project ? original : { ...original, event_series_id: initialSeries })
  const [confirmSeriesChange, setConfirmSeriesChange] = useState(false)
  const [language, setLanguage] = useState<'en' | 'fr'>('en')
  const [multiDay, setMultiDay] = useState(Boolean(project?.event_date && project.end_date && project.end_date !== project.event_date))
  const advanced = useRef<HTMLDetailsElement>(null)
  const [issues, setIssues] = useState<Issues>({})
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(location.state?.draftCreated === true ? 'Draft created.' : '')
  const [saving, setSaving] = useState(false)
  const [mediaActive, setMediaActive] = useState(false)
  const [organizationsActive, setOrganizationsActive] = useState(false)
  const [media, setMedia] = useState<ProjectMediaData | null>(null)
  const [featured, setFeatured] = useState(project?.is_featured ?? false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const featuredChanged = featured !== (record?.is_featured ?? false)
  const dirty = featuredChanged || fields.some(field => form[field] !== (!record && field === 'event_series_id' ? initialSeries : original[field]))
  const seriesChanged = Boolean(record?.event_series_id && record.event_series_id !== form.event_series_id)
  const selectedSeries = options.series.find(item => item.id === form.event_series_id)
  const saveRedirect = useRef(false)
  const pending = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    (dirty || saving || mediaActive || organizationsActive) && !saveRedirect.current &&
      (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search),
  )

  useEffect(() => {
    const element = dialog.current
    if (blocker.state === 'blocked' && element && !element.open) element.showModal()
    else if (blocker.state !== 'blocked' && element?.open) element.close()
  }, [blocker.state])

  useBeforeUnload(event => {
    if (dirty || saving || mediaActive || organizationsActive) { event.preventDefault(); event.returnValue = '' }
  })

  useEffect(() => {
    const controller = new AbortController()
    let request: AbortController | undefined
    function refresh() {
      request?.abort()
      request = new AbortController()
      const current = request
      const signal = AbortSignal.any([controller.signal, current.signal, AbortSignal.timeout(8000)])
      void fetchProjectRelationships(client, signal).then(data => {
        if (!controller.signal.aborted && !current.signal.aborted) { setOptions(data); setOptionsError(false) }
      }, () => {
        if (!controller.signal.aborted && !current.signal.aborted) setOptionsError(true)
      })
    }
    if (refreshOptions) refresh()
    window.addEventListener('focus', refresh)
    return () => { controller.abort(); window.removeEventListener('focus', refresh) }
  }, [client, refreshOptions])

  function change(field: Field, value: string) {
    if (field === 'event_series_id') setConfirmSeriesChange(false)
    setForm(current => ({
      ...current,
      [field]: value,
      ...(field === 'event_date' && (!multiDay || !value || !current.end_date)
        ? { end_date: value }
        : {}),
    }))
    setIssues(current => ({ ...current, [field]: undefined, ...(field === 'event_date' ? { end_date: undefined } : {}) }))
    setNotice('')
    setError('')
  }

  const status = record?.status ?? 'draft'
  const slugLocked = status !== 'draft' || Boolean(record?.published_at)
  const generatedSlug = slugLocked || form.slug.trim() ? '' : suggestSlug(form.title_en)
  const savedSeriesStatus = options.series.find(item => item.id === record?.event_series_id)?.status
  const publicProject = projectIsPublic(status, record?.event_series_id ?? null, savedSeriesStatus)
  const requirements = [
    { label: 'Valid saved page URL', met: slugPattern.test(record?.slug ?? '') },
    { label: 'Primary category', met: Boolean(record?.category_id) },
    ...publicationRequirements(record ?? {}),
  ]
  const ready = requirements.every(item => item.met)

  async function changePublication(next: PublicationStatus) {
    if (!record || pending.current || dirty || mediaActive || organizationsActive || (next === 'published' && !ready)) return
    pending.current = true
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const { data, error } = await client.from('projects').update({ status: next })
        .eq('id', record.id).eq('updated_at', record.updated_at).select().abortSignal(AbortSignal.timeout(10000)).maybeSingle()
      if (error?.code === '23514') setError('Publishing requirements are incomplete. Review the saved project and try again.')
      else if (error) setError('Could not change publication status. Try again.')
      else if (!data) setError('The project changed in another session. Reopen it before changing publication status.')
      else {
        setRecord(data)
        setNotice(next === 'published' ? 'Project published.' : next === 'draft' ? 'Project returned to draft.' : 'Project archived.')
      }
    } catch {
      setError('Could not change publication status. Try again.')
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  async function deleteProject() {
    if (!isAdmin || !record || status === 'published' || dirty || mediaActive || organizationsActive || pending.current) return
    setConfirmDelete(false)
    pending.current = true
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const { data, error } = await client.from('projects').delete().eq('id', record.id)
        .eq('updated_at', record.updated_at).neq('status', 'published').select('id')
        .abortSignal(AbortSignal.timeout(10000)).maybeSingle()
      if (error?.code === '23503') {
        const { count } = await client.from('dj_sets').select('id', { count: 'exact', head: true })
          .eq('project_id', record.id).abortSignal(AbortSignal.timeout(8000))
        setError(count ? 'DJ sets reference this project. Clear those associations before deleting the project.' :
          'Testimonials reference this project. Clear those associations before deleting the project.')
      }
      else if (error) setError('Could not delete this project. Try again.')
      else if (!data) setError('The project changed or is no longer available. Reopen it before deleting.')
      else {
        saveRedirect.current = true
        void navigate('/projects', { replace: true })
      }
    } catch {
      setError('Could not delete this project. Try again.')
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current) return
    const nextIssues: Issues = {}
    if (seriesChanged && !confirmSeriesChange) nextIssues.event_series_id = 'Confirm the change to this project’s existing event series.'
    if (form.slug.trim() && !slugPattern.test(form.slug.trim())) nextIssues.slug = 'Use lowercase letters, numbers, and single hyphens.'
    if (multiDay && ((form.event_date && !form.end_date) || (form.end_date && (!form.event_date || form.end_date < form.event_date)))) {
      nextIssues.end_date = 'Enter a start date and an end date on or after it.'
    }
    if (form.attendance && (!/^\d+$/.test(form.attendance) || Number(form.attendance) > 2147483647)) nextIssues.attendance = 'Enter a whole number from 0 to 2,147,483,647.'
    if (status === 'published') {
      if (!form.slug.trim()) nextIssues.slug = 'A slug is required for published projects.'
      if (!form.category_id) nextIssues.category_id = 'A category is required for published projects.'
      for (const field of ['title_en', 'title_fr', 'description_en', 'description_fr'] as const) {
        if (!form[field].trim()) nextIssues[field] = 'Required for published projects.'
      }
    }
    for (const field of ['event_date', 'end_date', 'attendance'] as const) {
      const input = event.currentTarget.elements.namedItem(field)
      if (input instanceof HTMLInputElement && input.validity.badInput) {
        nextIssues[field] = field === 'attendance' ? 'Enter a whole number.' : 'Enter a valid date.'
      }
    }
    setIssues(nextIssues)
    setNotice('')
    if (Object.keys(nextIssues).length) {
      if (nextIssues.title_en || nextIssues.description_en) setLanguage('en')
      else if (nextIssues.title_fr || nextIssues.description_fr) setLanguage('fr')
      if (nextIssues.slug && advanced.current) advanced.current.open = true
      setError('Review the highlighted fields and save again.')
      return
    }
    const payload = projectChanges({
      ...form,
      slug: generatedSlug || form.slug,
      end_date: multiDay ? form.end_date : form.event_date,
    }, original)
    if (featuredChanged) {
      payload.is_featured = featured
      if (!featured) payload.featured_order = null
    }
    if (record && !Object.keys(payload).length) return
    pending.current = true
    setSaving(true)
    setError('')
    try {
      const write = (values: TablesUpdate<'projects'>) => (record
        ? client.from('projects').update(values).eq('id', record.id).eq('updated_at', record.updated_at)
        : client.from('projects').insert(values)).select().maybeSingle()
      let result = await write(payload)
      // Let the unique constraint arbitrate competing writes, then try the next suffix.
      for (let suffix = 2; generatedSlug && result.error?.code === '23505' && suffix <= 32; suffix++) {
        result = await write({ ...payload, slug: `${generatedSlug}-${suffix}` })
      }

      if (result.error) {
        if (result.error.code === '23505') {
          if (advanced.current) advanced.current.open = true
          setIssues({ slug: generatedSlug ? 'Enter a custom page URL to continue.' : 'This page URL is already in use. Choose another.' })
          setError('The project could not be saved.')
        } else if (result.error.code === '42501') setError('You no longer have permission to save this project.')
        else if (result.error.code === '23503') setError('A selected category or event series is unavailable. Choose another option.')
        else if (result.error.code === '23514') setError('The database rejected these values. Review the project fields and try again.')
        else setError('The project could not be saved. Try again.')
        return
      }
      if (!result.data) {
        setError('The project changed or is no longer available. Copy your edits before reopening it.')
        return
      }
      if (!record) {
        saveRedirect.current = true
        void navigate(`/projects/${result.data.id}`, { replace: true, state: { draftCreated: true } })
        return
      }
      const saved = toFields(result.data)
      setRecord(result.data)
      setFeatured(result.data.is_featured)
      setOriginal(saved)
      setForm(saved)
      setNotice('Changes saved.')
    } catch {
      setError('The project could not be saved. Try again.')
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  function fieldProps(field: Field) {
    return {
      id: field, value: form[field], 'aria-invalid': Boolean(issues[field]),
      'aria-describedby': issues[field] ? `${field}-error` : undefined,
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => change(field, event.target.value),
    }
  }

  function issue(field: Field) {
    return issues[field] && <span id={`${field}-error`} className="form-error">{issues[field]}</span>
  }

  const languageName = language === 'en' ? 'English' : 'French'
  const title = record ? (record.title_en?.trim() || record.title_fr?.trim() || 'Untitled project') : 'New project'
  const titleField = `title_${language}` as const
  const descriptionField = `description_${language}` as const
  const involvementField = `involvement_${language}` as const

  return (
    <>
      <Link to="/projects" className="editor-back project-title-link"><ArrowLeft size={16} /> Projects</Link>
      <form onSubmit={save} noValidate>
        <div className="page-intro project-editor-heading">
          <div><h1>{title}</h1><Badge variant="outline" className="project-status" aria-label={`Current status: ${status}`}>{status}</Badge></div>
          <div className="editor-actions">
            {record && <Button variant="outline" asChild><Link to={`/projects/${record.id}/preview`} target="_blank" rel="noopener">Preview saved project</Link></Button>}
            {dirty && <span className="muted">Unsaved changes</span>}
            <Button type="submit" disabled={saving || Boolean(record && !dirty && !generatedSlug)}><Save />{saving ? 'Saving…' : record ? 'Save changes' : 'Create draft'}</Button>
          </div>
        </div>
        {record && <div className="publication-summary">
          <VisibilityBadge status={status} seriesId={record.event_series_id} seriesStatus={savedSeriesStatus} />
          {record.published_at && <p className="muted">Last published <time dateTime={record.published_at}>{new Date(record.published_at).toLocaleString('en-CA')}</time></p>}
          {publicProject && <p className="muted">Saved changes affect publicly accessible content.</p>}
          {status === 'published' && !publicProject && <p className="muted">This project is published but its event series keeps it hidden from visitors.</p>}
        </div>}
        {notice && <p className="editor-feedback" role="status">{notice}</p>}
        {error && <p className="editor-feedback form-error" role="alert">{error}</p>}
        <fieldset disabled={saving} className="editor-panels">
          <Card><CardContent>
            <h2>Project details</h2>
            <div className="editor-fields">
              <div>
                <label className="field" htmlFor="category_id"><span id="editor-category-label">Primary category</span><select {...fieldProps('category_id')} aria-labelledby="editor-category-label">
                  <option value="">No category</option>
                  {options.categories.map(item => <option key={item.id} value={item.id}>{item.name_en}</option>)}
                </select>{issue('category_id')}</label>
                {!options.categories.length && <p className="muted relationship-help">No categories yet. <Link className="project-title-link" to="/categories" target="_blank" rel="noopener">Manage categories (opens in a new tab)</Link></p>}
              </div>
              <div>
                <label className="field" htmlFor="event_series_id"><span id="editor-series-label">Event series</span><select {...fieldProps('event_series_id')} aria-labelledby="editor-series-label">
                  <option value="">No event series</option>
                  {options.series.map(item => <option key={item.id} value={item.id}>{item.title_en?.trim() || item.title_fr?.trim() || 'Untitled event series'}</option>)}
                </select>{issue('event_series_id')}</label>
                {!options.series.length && <p className="muted relationship-help">No event series yet. <Link className="project-title-link" to="/event-series" target="_blank" rel="noopener">Manage event series (opens in a new tab)</Link></p>}
                {requestedSeries && !initialSeries && !form.event_series_id && <p className="muted relationship-help">The requested event series is unavailable. You can choose another or create a standalone project.</p>}
                {seriesChanged && <label className="editor-date-toggle relationship-help">
                  <input type="checkbox" checked={confirmSeriesChange} onChange={event => {
                    setConfirmSeriesChange(event.target.checked)
                    setIssues(current => ({ ...current, event_series_id: undefined }))
                  }} /> Confirm change to this project’s existing event series
                </label>}
                {selectedSeries && selectedSeries.status !== 'published' && <p className="muted relationship-help">
                  Projects in this {selectedSeries.status} series stay hidden from the public even if their project status is published.
                </p>}
              </div>
              {optionsError && <p className="muted relationship-help" role="status">Could not refresh categories and event series. <Button type="button" variant="outline" size="sm" onClick={() => setRefreshOptions(value => value + 1)}>Retry options</Button></p>}
              <label className="field" htmlFor="attendance">Attendance<Input {...fieldProps('attendance')} type="number" min="0" max="2147483647" step="1" />{issue('attendance')}</label>
              <div className="editor-date-fields">
                <label className="field" htmlFor="event_date">{multiDay ? 'Start date' : 'Event date'}
                  <Input {...fieldProps('event_date')} type="date" />{issue('event_date')}
                </label>
                {multiDay && <label className="field" htmlFor="end_date">End date
                  <Input {...fieldProps('end_date')} type="date" min={form.event_date || undefined} />{issue('end_date')}
                </label>}
                <label className="editor-date-toggle">
                  <input type="checkbox" checked={multiDay} onChange={event => {
                    setMultiDay(event.target.checked)
                    change('end_date', form.event_date)
                  }} /> Multi-day event
                </label>
              </div>
              <label className="field" htmlFor="venue">Venue<Input {...fieldProps('venue')} /></label>
              <label className="field" htmlFor="location">Location<Input {...fieldProps('location')} /></label>
            </div>
          </CardContent></Card>
          <Card><CardContent>
            <div className="editor-section-heading"><h2>Bilingual content</h2>
              <div role="group" aria-label="Content language" className="project-view-controls">
                <Button type="button" variant={language === 'en' ? 'secondary' : 'ghost'} aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>English</Button>
                <Button type="button" variant={language === 'fr' ? 'secondary' : 'ghost'} aria-pressed={language === 'fr'} onClick={() => setLanguage('fr')}>French</Button>
              </div>
            </div>
            <div className="editor-copy">
              <label className="field" htmlFor={titleField}>{languageName} title<Input {...fieldProps(titleField)} lang={language} />{issue(titleField)}</label>
              <label className="field" htmlFor={descriptionField}>{languageName} description<textarea {...fieldProps(descriptionField)} aria-label={`${languageName} description`} lang={language} rows={5} />{issue(descriptionField)}</label>
              <label className="field" htmlFor={involvementField}>BOUPROD involvement ({languageName})<textarea {...fieldProps(involvementField)} aria-label={`BOUPROD involvement (${languageName})`} lang={language} rows={2} /></label>
            </div>
          </CardContent></Card>
          <Card><CardContent>
            <details ref={advanced} className="editor-advanced">
              <summary>Advanced settings</summary>
              <label className="field" htmlFor="slug"><span id="page-url-label">Page URL</span>
                <Input {...fieldProps('slug')} aria-labelledby="page-url-label" readOnly={slugLocked} placeholder={generatedSlug || 'event-name'} />
                <span className="muted">{slugLocked ? 'The existing URL is preserved.' : 'This is the last part of the public page address. Leave it blank to generate it from the English title.'}</span>
                {issue('slug')}
              </label>
            </details>
          </CardContent></Card>
          <Card><CardContent><h2>Featured work</h2>
            <label className="editor-date-toggle relationship-help"><input type="checkbox" checked={featured} onChange={event => {
              setFeatured(event.target.checked)
              setNotice('')
              setError('')
            }} /> Include in Featured work</label>
            <p className="muted">Only publicly visible projects from this selection appear on the public site.</p>
          </CardContent></Card>
        </fieldset>
      </form>
      <Card className="publication-panel"><CardContent>
        <h2>Publishing readiness</h2>
        <p className="muted">Required in the saved project</p>
        <Requirements items={requirements} />
        {media && (!media.cover || !media.gallery.length) && <p className="muted">
          Recommended before publishing{!media.cover && !media.gallery.length ? ' — add a cover image and gallery.' : !media.cover ? ' — add a cover image.' : ' — add gallery media.'}
        </p>}
        {record ? <PublicationControls subject="project" status={status} dirty={dirty} ready={ready} busy={saving || mediaActive || organizationsActive}
          hiddenBySeries={Boolean(record.event_series_id && savedSeriesStatus !== 'published')} onChange={next => void changePublication(next)} /> :
          <p className="muted">Create the draft to enable publication actions.</p>}
      </CardContent></Card>
      {record ? <ProjectMedia client={client} projectId={record.id} published={publicProject} onActivityChange={setMediaActive} onMediaChange={setMedia} /> :
        <Card className="project-media-panel"><CardContent><h2>Project media</h2>
          <p className="muted">Create the draft to add a cover or gallery.</p>
        </CardContent></Card>}
      {record && <ProjectOrganizations client={client} projectId={record.id} onActivityChange={setOrganizationsActive} disabled={saving} />}
      {isAdmin && record && <Card className="publication-panel"><CardContent>
        <h2>Permanent deletion</h2>
        <p className="muted relationship-help"><Link className="text-link" to={`/testimonials?project=${record.id}`}>View linked testimonials</Link>{' · '}
          <Link className="text-link" to={`/music?project=${record.id}`}>View linked DJ sets</Link></p>
        {status === 'published' ? <p className="muted">Return this project to draft or archive it before deleting.</p> :
          <div className="editor-section-heading"><p className="muted">Deletion removes the project and its media links. Library assets are kept.</p>
            <Button variant="outline" disabled={dirty || saving || mediaActive || organizationsActive} onClick={() => setConfirmDelete(true)}>Delete project</Button></div>}
      </CardContent></Card>}
      {confirmDelete && <ConfirmAction title="Permanently delete this project?" label="Delete permanently" destructive
        onClose={() => setConfirmDelete(false)} onConfirm={() => void deleteProject()}>
        <p>This removes the project and its associations. Media Library assets remain available.</p>
      </ConfirmAction>}
      <dialog ref={dialog} className="editor-dialog" aria-labelledby="unsaved-title" onCancel={event => {
        event.preventDefault()
        if (blocker.state === 'blocked') blocker.reset()
      }}>
        <h2 id="unsaved-title">{saving || organizationsActive ? 'Save in progress' : mediaActive ? 'Leave during media work?' : 'Discard unsaved changes?'}</h2>
        <p className="muted">{saving || organizationsActive ? 'Wait for the save to finish before leaving.' : mediaActive ? 'Leaving can interrupt media work and discard unsaved project details.' : 'Changes since your last save will be lost.'}</p>
        <div className="editor-actions">
          <Button variant="outline" onClick={() => { if (blocker.state === 'blocked') blocker.reset() }}>Stay here</Button>
          {!saving && !organizationsActive && <Button variant="destructive" onClick={() => { if (blocker.state === 'blocked') blocker.proceed() }}>Discard and leave</Button>}
        </div>
      </dialog>
    </>
  )
}
