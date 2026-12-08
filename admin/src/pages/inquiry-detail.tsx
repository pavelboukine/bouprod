import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useBeforeUnload, useBlocker, useNavigate, useParams } from 'react-router'
import { ArrowLeft, Copy, Mail, Save } from 'lucide-react'
import { ConfirmAction } from '@/components/publication-controls'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { contextTitle, inquiryId, inquirySources, inquiryStatuses, inquiryTypes, label,
  readInquiry, readNotification, received } from '@/inquiries/queries'
import type { AdminClient } from '@/lib/supabase'

type Detail = NonNullable<Awaited<ReturnType<typeof readInquiry>>>
const deliveryLabels = { pending: 'Pending', sent: 'Sent', failed: 'Failed' }
const deliveryErrors = { configuration: 'Check the server email settings.', provider_rejected: 'The provider rejected the message.',
  provider_unavailable: 'The provider could not be reached.', lease_expired: 'The previous attempt did not record an outcome.' }

function Back() {
  return <Link to="/inquiries" className="editor-back project-title-link"><ArrowLeft size={16} /> Inquiries</Link>
}

export default function InquiryDetail({ client, isAdmin }: { client: AdminClient; isAdmin: boolean }) {
  const { id = '' } = useParams()
  const valid = inquiryId.test(id)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ id: string; attempt: number; data: Detail | null | 'error' }>()
  const current = loaded?.id === id && loaded.attempt === attempt ? loaded.data : undefined

  useEffect(() => {
    if (!valid) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    void readInquiry(client, id, signal).then(data => {
      if (!controller.signal.aborted) setLoaded({ id, attempt, data })
    }, () => {
      if (!controller.signal.aborted) setLoaded({ id, attempt, data: 'error' })
    })
    return () => controller.abort()
  }, [attempt, client, id, valid])

  if (current && current !== 'error') return <Editor key={id} client={client} isAdmin={isAdmin} initial={current} />
  return <><Back /><section className="page-intro">
    <h1>{!valid || current === null ? 'Inquiry not found' : 'Inquiry details'}</h1>
    {current === 'error' && <div role="alert"><p>Could not load the inquiry.</p>
      <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div>}
    {valid && current === undefined && <p role="status">Loading inquiry…</p>}
  </section></>
}

function Editor({ client, isAdmin, initial }: { client: AdminClient; isAdmin: boolean; initial: Detail }) {
  const navigate = useNavigate()
  const [record, setRecord] = useState(initial.inquiry)
  const [notification, setNotification] = useState(initial.notification)
  const [status, setStatus] = useState(record.status)
  const [note, setNote] = useState(record.internal_note ?? '')
  const [task, setTask] = useState<'save' | 'retry' | 'refresh' | 'delete' | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const pending = useRef(false)
  const leaving = useRef(false)
  const dirty = status !== record.status || note !== (record.internal_note ?? '')
  const canDelete = ['closed', 'spam'].includes(record.status)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => !leaving.current
    && (dirty || Boolean(task)) && currentLocation.pathname !== nextLocation.pathname)
  useBeforeUnload(event => { if (dirty || task) { event.preventDefault(); event.returnValue = '' } })
  const project = contextTitle(record.project_context, record.language)
  const capability = contextTitle(record.capability_context, record.language)
  const selected = Array.isArray(record.selected_capabilities)
    ? record.selected_capabilities.flatMap(item => contextTitle(item, record.language) ?? []) : []
  const eventInfo = [
    ['Organization', record.organization], ['Event type', record.event_type], ['Event date', record.event_date],
    ['Venue or location', record.venue], ['Estimated attendance', record.attendance?.toLocaleString('en-CA')],
    ['Partner’s name', record.partner_name],
  ].filter(([, value]) => Boolean(value))

  async function run(action: NonNullable<typeof task>) {
    if (pending.current || (action === 'delete' && (!isAdmin || !canDelete || dirty))) return
    pending.current = true
    setTask(action)
    setDeleting(false)
    setError('')
    setNotice('')
    try {
      const signal = AbortSignal.timeout(20_000)
      if (action === 'save') {
        const next = note.trim() ? note.replaceAll(/\r\n?/g, '\n') : null
        if ([...(next ?? '')].length > 4000) { setError('Use at most 4,000 characters for the internal note.'); return }
        const result = await client.from('inquiries').update({ status, internal_note: next })
          .eq('id', record.id).eq('updated_at', record.updated_at).select('*').abortSignal(signal).maybeSingle()
        if (result.error) throw new Error()
        if (!result.data) { setError('This inquiry changed in another session. Copy your edits before reopening it.'); return }
        setRecord(result.data)
        setNote(result.data.internal_note ?? '')
        setNotice('Inquiry updated.')
      } else if (action === 'delete') {
        const result = await client.rpc('delete_inquiry', { target: record.id, version: record.updated_at }).abortSignal(signal)
        if (result.error?.code === '55000') { setError('A notification is being delivered. Try deleting again after the attempt finishes.'); return }
        if (result.error) throw new Error()
        if (!result.data) { setError('This inquiry changed or is no longer eligible for deletion. Reopen it and check the saved status.'); return }
        leaving.current = true
        void navigate('/inquiries', { replace: true })
      } else {
        if (action === 'retry') {
          const result = await client.functions.invoke<{ status: string }>('inquiry-notifications', { body: { id: record.id }, signal })
          if (result.error?.context instanceof Response && result.error.context.status === 409) {
            setError('This notification is unavailable for retry. Refresh its status or wait 30 seconds after the last attempt.')
          } else if (result.error) throw new Error()
          else if (result.data?.status === 'failed') setError('The email could not be sent. The inquiry is saved.')
          else setNotice('Notification sent.')
        }
        setNotification(await readNotification(client, record.id, signal))
      }
    } catch {
      setError(action === 'save' ? 'Could not save changes. Your edits are still here.' :
        action === 'delete' ? 'Could not delete the inquiry. Try again.' :
          'Could not confirm the notification status. Refresh it before retrying.')
    } finally { pending.current = false; setTask(null) }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    if (dirty) void run('save')
  }

  async function copyEmail() {
    try { await navigator.clipboard.writeText(record.email); setError(''); setNotice('Email address copied.') }
    catch { setNotice(''); setError('Could not copy automatically. You can select and copy the email address.') }
  }

  return <>
    <Back />
    <div className="page-intro inquiry-heading"><h1>{record.first_name} {record.last_name}</h1>
      <div className="project-badges">
        <Badge variant={record.status === 'new' ? 'default' : 'outline'}>{label(inquiryStatuses, record.status)}</Badge>
        <Badge variant="outline">{label(inquiryTypes, record.inquiry_type)}</Badge>
      </div>
      <p className="muted relationship-help">Received <time dateTime={record.created_at}>{received(record.created_at)}</time></p>
    </div>
    {error && <p role="alert" className="editor-feedback form-error">{error}</p>}
    {notice && <p role="status" className="editor-feedback">{notice}</p>}
    <div className="inquiry-details">
      <Card><CardContent className="inquiry-section">
        <h2>Client and message</h2>
        <dl className="inquiry-facts">
          <div><dt>Email</dt><dd>{record.email}</dd></div>
          {record.phone && <div><dt>Phone</dt><dd>{record.phone}</dd></div>}
          <div><dt>Preferred language</dt><dd>{record.language === 'fr' ? 'French' : 'English'}</dd></div>
        </dl>
        <div className="editor-actions">
          <Button variant="outline" onClick={() => void copyEmail()}><Copy /> Copy email</Button>
          <Button variant="outline" asChild><a href={'mailto:' + encodeURIComponent(record.email).replace('%40', '@')}><Mail /> Reply by email</a></Button>
        </div>
        <div className="inquiry-message"><h3>Original message</h3><p lang={record.language}>{record.message}</p></div>
      </CardContent></Card>
      {(eventInfo.length > 0 || record.source || project || capability || selected.length > 0) && <Card><CardContent className="inquiry-section">
        <h2>Event and context</h2>
        <dl className="inquiry-facts">
          {eventInfo.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}
          {record.source && <div><dt>Source page</dt><dd>{label(inquirySources, record.source)}</dd></div>}
          {project && <div><dt>Originating project</dt><dd>{project}</dd></div>}
          {capability && <div><dt>Originating capability</dt><dd>{capability}</dd></div>}
        </dl>
        {selected.length > 0 && <div><h3>Selected services</h3><ul>{selected.map((title, index) => <li key={index}>{title}</li>)}</ul></div>}
      </CardContent></Card>}
      <Card><CardContent className="inquiry-section">
        <form className="editor-copy" onSubmit={save}>
          <h2>Inquiry follow-up</h2>
          <fieldset className="editor-panels inquiry-fields" disabled={Boolean(task)}>
            <label className="field"><span id="inquiry-detail-status">Status</span>
              <select aria-labelledby="inquiry-detail-status" value={status} onChange={event => setStatus(event.target.value)}>
                {Object.entries(inquiryStatuses).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select></label>
            <label className="field"><span id="inquiry-note">Internal note</span>
              <textarea aria-labelledby="inquiry-note" rows={5} maxLength={4000} value={note} onChange={event => setNote(event.target.value)} /></label>
          </fieldset>
          <div className="editor-actions">
            <Button type="submit" disabled={!dirty || Boolean(task)}><Save />{task === 'save' ? 'Saving…' : 'Save changes'}</Button>
            {dirty && <span className="muted">Unsaved changes</span>}
          </div>
        </form>
      </CardContent></Card>
      <Card><CardContent className="inquiry-section">
        <h2>Internal email notification</h2>
        {notification === 'error' ? <p role="alert">Could not load the delivery status.</p> : notification ? <>
          <dl className="inquiry-facts">
            <div><dt>Delivery</dt><dd><Badge variant="outline">{label(deliveryLabels, notification.status)}</Badge></dd></div>
            <div><dt>Attempts</dt><dd>{notification.attempts}</dd></div>
            {notification.last_attempt_at && <div><dt>Last attempt</dt><dd><time dateTime={notification.last_attempt_at}>{received(notification.last_attempt_at)}</time></dd></div>}
            {notification.sent_at && <div><dt>Sent</dt><dd><time dateTime={notification.sent_at}>{received(notification.sent_at)}</time></dd></div>}
          </dl>
          {notification.last_error && <p className="muted">{label(deliveryErrors, notification.last_error)}</p>}
        </> : <p className="muted">No delivery record is available.</p>}
        <div className="editor-actions">
          <Button variant="outline" disabled={Boolean(task)} onClick={() => void run('refresh')}>Refresh delivery status</Button>
          {notification && notification !== 'error' && notification.status === 'failed' && notification.attempts < 8 && record.status !== 'spam' &&
            <Button variant="outline" disabled={Boolean(task)} onClick={() => void run('retry')}>{task === 'retry' ? 'Retrying…' : 'Retry notification'}</Button>}
        </div>
      </CardContent></Card>
      {isAdmin && <Card><CardContent className="inquiry-section">
        <h2>Permanent deletion</h2>
        {canDelete ? <Button variant="outline" disabled={dirty || Boolean(task)} onClick={() => setDeleting(true)}>Delete inquiry</Button>
          : <p className="muted">Save the inquiry as Closed or Spam before deleting it.</p>}
      </CardContent></Card>}
    </div>
    {deleting && <ConfirmAction title="Permanently delete this inquiry?" label="Delete permanently" destructive
      onClose={() => setDeleting(false)} onConfirm={() => void run('delete')}>
      <p>The inquiry, internal note and notification record will be removed. Email already delivered stays in the recipient’s inbox.</p>
    </ConfirmAction>}
    {blocker.state === 'blocked' && <ConfirmAction title={task ? 'Work in progress' : 'Discard unsaved changes?'}
      label="Discard and leave" disabled={Boolean(task)} onClose={blocker.reset} onConfirm={blocker.proceed}>
      <p>{task ? 'Wait for the current request to finish.' : 'Changes since your last save will be lost.'}</p>
    </ConfirmAction>}
  </>
}
