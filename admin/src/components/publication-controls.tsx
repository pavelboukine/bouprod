import { useEffect, useRef, useState } from 'react'
import { Check, Circle } from 'lucide-react'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { PublicationStatus } from '@/lib/publication'
import { projectIsPublic } from '@/lib/publication'

export function VisibilityBadge({ status, seriesId, seriesStatus }: { status: string; seriesId: string | null; seriesStatus?: string }) {
  const visible = projectIsPublic(status, seriesId, seriesStatus)
  return <Badge variant="outline" className="visibility-badge">{visible ? 'Public' : status === 'published' ? 'Hidden by series' : 'Private'}</Badge>
}

export function Requirements({ items }: { items: { label: string; met: boolean }[] }) {
  return <ul className="editor-checklist">
    {items.map(({ label, met }) => <li key={label}>{met ? <Check size={16} aria-hidden /> : <Circle size={16} aria-hidden />}
      <span className="sr-only">{met ? 'Complete: ' : 'Needed: '}</span>{label}</li>)}
  </ul>
}

export function ConfirmAction({ title, children, label, disabled, destructive, onClose, onConfirm }: {
  title: string; children: ReactNode; label: string; disabled?: boolean; destructive?: boolean
  onClose: () => void; onConfirm: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} className="editor-dialog" aria-labelledby="content-action-title" onCancel={event => {
    event.preventDefault()
    onClose()
  }}>
    <h2 id="content-action-title">{title}</h2>
    <div className="confirmation-copy">{children}</div>
    <div className="editor-actions">
      <Button variant="outline" onClick={onClose}>Cancel</Button>
      <Button variant={destructive ? 'destructive' : 'default'} disabled={disabled} onClick={onConfirm}>{label}</Button>
    </div>
  </dialog>
}

export function PublicationControls({ subject, status, ready, dirty, busy, hiddenBySeries, loadImpact, onChange }: {
  subject: 'project' | 'event series' | 'organization' | 'testimonial' | 'DJ set' | 'capability'; status: string; ready: boolean; dirty: boolean; busy: boolean; hiddenBySeries?: boolean
  loadImpact?: (signal: AbortSignal) => Promise<number>
  onChange: (status: PublicationStatus, expectedImpact?: number) => void
}) {
  const [selected, setSelected] = useState<PublicationStatus | null>(null)
  const [impact, setImpact] = useState<number | 'error' | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!selected || !loadImpact) return
    const controller = new AbortController()
    void loadImpact(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(
      count => { if (!controller.signal.aborted) setImpact(count) },
      () => { if (!controller.signal.aborted) setImpact('error') },
    )
    return () => controller.abort()
  }, [selected, loadImpact, attempt])
  const actions: { next: PublicationStatus; label: string }[] = []
  if (status !== 'published') actions.push({ next: 'published', label: (status === 'archived' ? 'Republish ' : 'Publish ') + subject })
  if (status !== 'draft') actions.push({ next: 'draft', label: 'Return to draft' })
  if (status !== 'archived') actions.push({ next: 'archived', label: 'Archive ' + subject })
  const action = actions.find(item => item.next === selected)

  return <div className="publication-controls">
    {dirty && <p className="muted">Save your changes before changing publication status.</p>}
    <div className="editor-actions">{actions.map(({ next, label }) => <Button key={next} type="button"
      variant={next === 'published' ? 'default' : 'outline'} disabled={busy || dirty || (next === 'published' && !ready)}
      onClick={() => { setImpact(null); setSelected(next) }}>{label}</Button>)}</div>
    {action && <ConfirmAction title={action.label + '?'} label="Confirm" disabled={Boolean(loadImpact && typeof impact !== 'number') || dirty || busy}
      onClose={() => setSelected(null)} onConfirm={() => {
        setSelected(null)
        onChange(action.next, typeof impact === 'number' ? impact : undefined)
      }}>
      {subject === 'project' && <p>{selected === 'published'
        ? hiddenBySeries ? 'The project will stay hidden until its event series is published.' : 'The saved project and its associated media will be eligible for public access.'
        : 'The project will be hidden from visitors. Its content, page URL and media associations are kept.'}</p>}
      {subject === 'organization' && <p>{selected === 'published'
        ? 'This saved organization can appear on the homepage and on public projects where it is selected.'
        : 'This organization will be hidden from the public. Its logo and project associations are kept.'}</p>}
      {subject === 'testimonial' && <p>{selected === 'published'
        ? 'The saved testimonial will appear publicly when its linked records are public.'
        : 'The testimonial will be hidden from visitors. Its text and associations are kept.'}</p>}
      {subject === 'DJ set' && <p>{selected === 'published'
        ? 'The saved set will appear in Music when its linked project, if any, is public.'
        : 'The set will be hidden from visitors. Its video link and thumbnail are kept.'}</p>}
      {subject === 'capability' && <p>{selected === 'published'
        ? 'The saved capability will appear in its configured website placement.'
        : 'The capability will be hidden from visitors. Its cover and related projects are kept.'}</p>}
      {loadImpact && (impact === null ? <p role="status">Counting published editions…</p> : impact === 'error'
        ? <div role="alert"><p>Could not count published editions.</p><Button variant="outline" onClick={() => { setImpact(null); setAttempt(value => value + 1) }}>Retry count</Button></div>
        : <p><strong>{impact} published {impact === 1 ? 'edition' : 'editions'}</strong> {selected === 'published' ? 'will become publicly visible.' :
          status === 'published' ? 'will be hidden from the public.' : 'will remain hidden from the public.'} Their individual publication statuses are kept.</p>)}
    </ConfirmAction>}
  </div>
}
