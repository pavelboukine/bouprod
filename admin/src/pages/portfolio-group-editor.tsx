import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useBeforeUnload, useBlocker, useNavigate, useParams } from 'react-router'
import { ArrowLeft, Save } from 'lucide-react'
import { PublicationControls, Requirements } from '@/components/publication-controls'
import { publicationRequirements } from '@/lib/publication'
import type { PublicationStatus } from '@/lib/publication'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { slugPattern, suggestSlug } from '@/lib/content-slug'
import type { AdminClient } from '@/lib/supabase'
import { countGroupProjects, groups } from './portfolio-group-queries'
import type { GroupKind } from './portfolio-group-queries'
import { SeriesProjects } from './series-projects'

const defaults = { english: '', french: '', description_en: '', description_fr: '', order: '0', slug: '' }
type Fields = typeof defaults
type SavedGroup = { id: string; status: string; updatedAt: string; fields: Fields }

function categoryRecord(item: { id: string; name_en: string; name_fr: string; display_order: number; slug: string; updated_at: string }): SavedGroup {
  return { id: item.id, status: '', updatedAt: item.updated_at, fields: {
    ...defaults, english: item.name_en, french: item.name_fr, order: String(item.display_order), slug: item.slug,
  } }
}

function seriesRecord(item: {
  id: string; title_en: string | null; title_fr: string | null; description_en: string | null; description_fr: string | null
  status: string; display_order: number; slug: string; updated_at: string
}): SavedGroup {
  return { id: item.id, status: item.status, updatedAt: item.updated_at, fields: {
    english: item.title_en ?? '', french: item.title_fr ?? '', description_en: item.description_en ?? '',
    description_fr: item.description_fr ?? '', order: String(item.display_order), slug: item.slug,
  } }
}

async function readGroup(client: AdminClient, kind: GroupKind, id: string, signal: AbortSignal) {
  if (kind === 'category') {
    const result = await client.from('categories').select().eq('id', id).abortSignal(signal).maybeSingle()
    if (result.error) throw result.error
    return result.data && categoryRecord(result.data)
  }
  const result = await client.from('event_series').select().eq('id', id).abortSignal(signal).maybeSingle()
  if (result.error) throw result.error
  return result.data && seriesRecord(result.data)
}

async function writeGroup(client: AdminClient, kind: GroupKind, record: SavedGroup | null, form: Fields, slug: string) {
  const common = { slug, display_order: Number(form.order) }
  if (kind === 'category') {
    const values = { ...common, name_en: form.english.trim(), name_fr: form.french.trim() }
    const result = await (record ? client.from('categories').update(values).eq('id', record.id).eq('updated_at', record.updatedAt) :
      client.from('categories').insert(values)).select().maybeSingle()
    return { error: result.error, saved: result.data && categoryRecord(result.data) }
  }
  const values = {
    ...common, title_en: form.english.trim() || null, title_fr: form.french.trim() || null,
    description_en: form.description_en.trim() || null, description_fr: form.description_fr.trim() || null,
  }
  const result = await (record ? client.from('event_series').update(values).eq('id', record.id).eq('updated_at', record.updatedAt) :
    client.from('event_series').insert({ ...values, status: 'draft' })).select().maybeSingle()
  return { error: result.error, saved: result.data && seriesRecord(result.data) }
}

export default function PortfolioGroupEditor({ client, kind, isAdmin }: { client: AdminClient; kind: GroupKind; isAdmin: boolean }) {
  const { id } = useParams()
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ id: string; kind: GroupKind; attempt: number; data: SavedGroup | 'missing' | 'error' }>()
  const result = loaded && loaded.id === id && loaded.kind === kind && loaded.attempt === attempt ? loaded.data : null

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
      return
    }
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    void readGroup(client, kind, id, signal).then(data => {
      if (!controller.signal.aborted) setLoaded({ id, kind, attempt, data: data ?? 'missing' })
    }, () => {
      if (!controller.signal.aborted) setLoaded({ id, kind, attempt, data: 'error' })
    })
    return () => controller.abort()
  }, [client, kind, id, attempt])

  if (!id || (result && typeof result !== 'string')) {
    return <GroupForm key={kind + (id ?? 'new')} client={client} kind={kind} isAdmin={isAdmin} initial={typeof result === 'object' ? result : null} />
  }
  const section = groups[kind]
  const missing = result === 'missing' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
  return <section className="page-intro">
    <Link to={section.path} className="editor-back project-title-link"><ArrowLeft size={16} /> {section.title}</Link>
    <h1>{missing ? 'Content not found' : `Edit ${section.name}`}</h1>
    {result === 'error' ? <div role="alert"><p>Could not open this {section.name}.</p><Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div> :
      !missing && <p className="muted" role="status">Loading…</p>}
  </section>
}

function GroupForm({ client, kind, isAdmin, initial }: { client: AdminClient; kind: GroupKind; isAdmin: boolean; initial: SavedGroup | null }) {
  const section = groups[kind]
  const category = kind === 'category'
  const navigate = useNavigate()
  const [record, setRecord] = useState(initial)
  const [form, setForm] = useState(initial?.fields ?? defaults)
  const [language, setLanguage] = useState<'english' | 'french'>('english')
  const [pending, setPending] = useState(false)
  const [seriesBusy, setSeriesBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [issues, setIssues] = useState<Partial<Record<keyof Fields, string>>>({})
  const [projectCount, setProjectCount] = useState<number | 'error' | null>(null)
  const [countVersion, setCountVersion] = useState(0)
  const operation = useRef(false)
  const leavingAfterSuccess = useRef(false)
  const navigationDialog = useRef<HTMLDialogElement>(null)
  const deleteDialog = useRef<HTMLDialogElement>(null)
  const advanced = useRef<HTMLDetailsElement>(null)
  const dirty = (Object.keys(defaults) as (keyof Fields)[]).some(field => form[field] !== (record?.fields ?? defaults)[field])
  const id = record?.id
  const status = record?.status || 'draft'
  const blocked = useBlocker(({ currentLocation, nextLocation }) =>
    !leavingAfterSuccess.current && (dirty || pending || seriesBusy) && currentLocation.pathname !== nextLocation.pathname)

  useBeforeUnload(event => {
    if (dirty || pending || seriesBusy) { event.preventDefault(); event.returnValue = '' }
  })

  useEffect(() => {
    const dialog = navigationDialog.current
    if (blocked.state === 'blocked' && dialog && !dialog.open) dialog.showModal()
    else if (blocked.state !== 'blocked' && dialog?.open) dialog.close()
  }, [blocked.state])

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    void countGroupProjects(client, kind, id, signal).then(
      count => { if (!controller.signal.aborted) setProjectCount(count) },
      () => { if (!controller.signal.aborted) setProjectCount('error') },
    )
    return () => controller.abort()
  }, [client, kind, id, countVersion])

  const automatic = !record && !form.slug.trim()
  const suggested = suggestSlug(form.english) || suggestSlug(form.french) || (category ? 'category' : 'untitled-series')
  const urlLocked = Boolean(record && (category || status !== 'draft'))

  function field(name: keyof Fields) {
    return {
      id: name, value: form[name], 'aria-invalid': Boolean(issues[name]),
      'aria-describedby': issues[name] ? name + '-issue' : undefined,
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setForm(value => ({ ...value, [name]: event.target.value }))
        setIssues(value => ({ ...value, [name]: undefined }))
        setNotice('')
        setError('')
      },
    }
  }

  function issue(name: keyof Fields) {
    return issues[name] && <span id={name + '-issue'} className="form-error">{issues[name]}</span>
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (operation.current || seriesBusy) return
    const validation: typeof issues = {}
    const slug = automatic ? suggested : form.slug.trim()
    if (!slugPattern.test(slug)) validation.slug = 'Use lowercase letters, numbers, and single hyphens.'
    if (!/^-?\d+$/.test(form.order) || Number(form.order) < -2147483648 || Number(form.order) > 2147483647) {
      validation.order = 'Enter a whole number in the supported range.'
    }
    if (category || status === 'published') {
      if (!form.english.trim()) validation.english = 'English is required.'
      if (!form.french.trim()) validation.french = 'French is required.'
    }
    if (!category && status === 'published') {
      if (!form.description_en.trim()) validation.description_en = 'An English description is required for a published series.'
      if (!form.description_fr.trim()) validation.description_fr = 'A French description is required for a published series.'
    }
    setIssues(validation)
    setNotice('')
    if (Object.keys(validation).length) {
      if (validation.slug && advanced.current) advanced.current.open = true
      if (!category && (validation[language === 'english' ? 'french' : 'english'] || validation[language === 'english' ? 'description_fr' : 'description_en'])) {
        if (!validation[language] && !validation[language === 'english' ? 'description_en' : 'description_fr']) {
          setLanguage(language === 'english' ? 'french' : 'english')
        }
      }
      setError('Review the highlighted fields and save again.')
      return
    }
    operation.current = true
    setPending(true)
    setError('')
    try {
      let result = await writeGroup(client, kind, record, form, slug)
      for (let suffix = 2; automatic && result.error?.code === '23505' && suffix <= 32; suffix++) {
        result = await writeGroup(client, kind, null, form, slug + '-' + suffix)
      }
      if (result.error?.code === '23505') {
        if (advanced.current) advanced.current.open = true
        setIssues({ slug: automatic ? 'Choose a different page URL.' : 'This page URL is already in use.' })
        setError('Could not save these changes.')
      } else if (result.error) {
        setError('Could not save these changes. Try again.')
      } else if (!result.saved) {
        setError('This record changed or is no longer available. Copy your edits before reopening it.')
      } else if (!record) {
        leavingAfterSuccess.current = true
        void navigate(section.path + '/' + result.saved.id, { replace: true })
      } else {
        setRecord(result.saved)
        setForm(result.saved.fields)
        setNotice('Changes saved.')
      }
    } catch {
      setError('Could not save these changes. Try again.')
    } finally {
      operation.current = false
      setPending(false)
    }
  }

  const requirements = publicationRequirements(record ? {
    title_en: record.fields.english, title_fr: record.fields.french,
    description_en: record.fields.description_en, description_fr: record.fields.description_fr,
  } : {})
  const ready = requirements.every(item => item.met)
  const loadImpact = useCallback(async (signal: AbortSignal) => {
    if (!id) throw new Error('Event series unavailable')
    const { count, error } = await client.from('projects').select('id', { count: 'exact', head: true })
      .eq('event_series_id', id).eq('status', 'published').abortSignal(signal)
    if (error || count === null) throw new Error('Could not count published editions')
    return count
  }, [client, id])

  async function changePublication(next: PublicationStatus, impact?: number) {
    if (category || !record || impact === undefined || operation.current || seriesBusy || dirty || (next === 'published' && !ready)) return
    operation.current = true
    setPending(true)
    setNotice('')
    setError('')
    try {
      const { data, error } = await client.rpc('set_event_series_publication', {
        target_series: record.id, expected_updated_at: record.updatedAt, next_status: next, expected_published_editions: impact,
      }).abortSignal(AbortSignal.timeout(10000))
      if (error?.code === '40001') setError(error.message.includes('Published editions') ?
        'The published edition count changed. Open the action again to review the impact.' : 'The event series changed. Reopen it before changing publication status.')
      else if (error?.code === '23514') setError('Publishing requires saved English and French titles and descriptions.')
      else if (error || !data) setError('Could not change publication status. Try again.')
      else {
        setRecord(seriesRecord(data))
        setNotice(next === 'published' ? 'Event series published.' : next === 'draft' ? 'Event series returned to draft.' : 'Event series archived.')
      }
    } catch {
      setError('Could not change publication status. Try again.')
    } finally {
      operation.current = false
      setPending(false)
    }
  }

  async function remove() {
    if (!isAdmin || !record || projectCount !== 0 || dirty || operation.current || seriesBusy) return
    deleteDialog.current?.close()
    operation.current = true
    setPending(true)
    setNotice('')
    setError('')
    try {
      const result = await client.from(category ? 'categories' : 'event_series').delete()
        .eq('id', record.id).eq('updated_at', record.updatedAt).select('id').maybeSingle()
      if (result.error?.code === '23503') {
        setProjectCount(null)
        setCountVersion(value => value + 1)
        setError(`Projects now use this ${section.name}. Remove or change those associations before deleting it.`)
      } else if (result.error) {
        setError(`Could not delete this ${section.name}. Try again.`)
      } else if (!result.data) {
        setError('This record changed or is no longer available. Reopen it before deleting.')
      } else {
        leavingAfterSuccess.current = true
        void navigate(section.path, { replace: true })
      }
    } catch {
      setError(`Could not delete this ${section.name}. Try again.`)
    } finally {
      operation.current = false
      setPending(false)
    }
  }

  const languageLabel = language === 'english' ? 'English' : 'French'
  const description = language === 'english' ? 'description_en' : 'description_fr'
  const title = record ? record.fields.english || record.fields.french || 'Untitled event series' : 'New ' + section.name

  return <>
    <Link to={section.path} className="editor-back project-title-link"><ArrowLeft size={16} /> {section.title}</Link>
    <form noValidate onSubmit={save} className="taxonomy-editor">
      <div className="page-intro project-editor-heading">
        <div><h1>{title}</h1>{!category && <Badge variant="outline" className="project-status" aria-label={`Current status: ${status}`}>{status}</Badge>}</div>
        <div className="editor-actions">{dirty && <span className="muted">Unsaved changes</span>}
          <Button type="submit" disabled={pending || seriesBusy || Boolean(record && !dirty)}><Save />{pending ? 'Working…' : record ? 'Save changes' : category ? 'Create category' : 'Create draft'}</Button>
        </div>
      </div>
      {notice && <p className="editor-feedback" role="status">{notice}</p>}
      {error && <p className="editor-feedback form-error" role="alert">{error}</p>}
      <fieldset disabled={pending} className="editor-panels">
        <Card><CardContent>
          {category ? <><h2>Category details</h2><div className="editor-fields">
            <label className="field" htmlFor="english">English name<Input {...field('english')} lang="en" required />{issue('english')}</label>
            <label className="field" htmlFor="french">French name<Input {...field('french')} lang="fr" required />{issue('french')}</label>
          </div></> : <>
            <div className="editor-section-heading"><h2>Bilingual content</h2>
              <div role="group" aria-label="Content language" className="project-view-controls">
                <Button type="button" variant={language === 'english' ? 'secondary' : 'ghost'} aria-pressed={language === 'english'} onClick={() => setLanguage('english')}>English</Button>
                <Button type="button" variant={language === 'french' ? 'secondary' : 'ghost'} aria-pressed={language === 'french'} onClick={() => setLanguage('french')}>French</Button>
              </div>
            </div>
            <div className="editor-copy">
              <label className="field" htmlFor={language}>{languageLabel} title<Input {...field(language)} lang={language === 'english' ? 'en' : 'fr'} />{issue(language)}</label>
              <label className="field" htmlFor={description}>{languageLabel} description<textarea {...field(description)} lang={language === 'english' ? 'en' : 'fr'} rows={5} />{issue(description)}</label>
            </div>
          </>}
          <div className="editor-fields">
            <label className="field" htmlFor="order"><span>Display order</span><Input {...field('order')} type="number" step="1" />
              <span className="muted">Lower numbers appear first.</span>{issue('order')}
            </label>
          </div>
          <details ref={advanced} className="editor-advanced taxonomy-advanced">
            <summary>Advanced settings</summary>
            <label className="field" htmlFor="slug"><span>Page URL</span>
              <Input {...field('slug')} readOnly={urlLocked} placeholder={automatic ? suggested : undefined} />
              <span className="muted">{urlLocked ? 'The existing page URL is preserved.' : 'The last part of the page address. New records can generate it automatically.'}</span>
              {issue('slug')}
            </label>
          </details>
        </CardContent></Card>
      </fieldset>
    </form>
    {!category && <Card className="publication-panel taxonomy-editor"><CardContent>
      <h2>Publishing readiness</h2>
      <p className="muted">Required in the saved series</p>
      <Requirements items={requirements} />
      {record ? <PublicationControls subject="event series" status={status} dirty={dirty} ready={ready}
        busy={pending || seriesBusy} loadImpact={loadImpact} onChange={(next, count) => void changePublication(next, count)} /> :
        <p className="muted">Create the draft to enable publication actions.</p>}
    </CardContent></Card>}
    {record && <div className="taxonomy-results">
      {!category && <SeriesProjects client={client} id={record.id} status={status} busy={pending}
        onBusy={setSeriesBusy} onAttached={() => setCountVersion(value => value + 1)} />}
      <Card className="taxonomy-actions"><CardContent>
        <div className="editor-section-heading"><h2>{category ? 'Associated projects' : 'Manage event series'}</h2>
          {isAdmin && projectCount === 0 && <Button variant="outline" disabled={pending || seriesBusy || dirty} onClick={() => deleteDialog.current?.showModal()}>Delete {section.name}</Button>}
        </div>
        {projectCount === null ? <p className="muted" role="status">Loading project count…</p> : projectCount === 'error' ?
          <div role="alert"><p>Could not load the project count.</p><Button variant="outline" onClick={() => setCountVersion(value => value + 1)}>Retry count</Button></div> :
          <p className="muted">{projectCount} {projectCount === 1 ? 'project uses' : 'projects use'} this {section.name}.
            {projectCount > 0 && ' Change those project associations before deletion.'}
            {projectCount === 0 && !isAdmin && ' Only administrators can delete it.'}
            {projectCount === 0 && isAdmin && dirty && ' Save or discard your edits before deleting.'}
          </p>}
      </CardContent></Card>
    </div>}
    <dialog ref={deleteDialog} className="editor-dialog" aria-labelledby="delete-title">
      <h2 id="delete-title">Delete this {section.name}?</h2>
      <p>This permanently deletes {title}.</p>
      <div className="editor-actions"><Button variant="outline" onClick={() => deleteDialog.current?.close()}>Cancel</Button>
        <Button variant="destructive" onClick={() => void remove()}>Confirm deletion</Button></div>
    </dialog>
    <dialog ref={navigationDialog} className="editor-dialog" aria-labelledby="group-unsaved-title" onCancel={event => {
      event.preventDefault()
      if (blocked.state === 'blocked') blocked.reset()
    }}>
      <h2 id="group-unsaved-title">{pending || seriesBusy ? 'Save in progress' : 'Discard unsaved changes?'}</h2>
      <p className="muted">{pending || seriesBusy ? 'Wait for the save to finish before leaving.' : 'Changes since your last save will be lost.'}</p>
      <div className="editor-actions"><Button variant="outline" onClick={() => { if (blocked.state === 'blocked') blocked.reset() }}>Stay here</Button>
        {!pending && !seriesBusy && <Button variant="destructive" onClick={() => { if (blocked.state === 'blocked') blocked.proceed() }}>Discard and leave</Button>}</div>
    </dialog>
  </>
}
