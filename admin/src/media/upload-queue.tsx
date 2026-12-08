import { useEffect, useRef, useState } from 'react'
import { useBeforeUnload, useBlocker } from 'react-router'
import { UploadCloud } from 'lucide-react'
import { isVideoFile } from '@/lib/image-preparation'
import { Button } from '@/components/ui/button'
import { createMediaTransfer, TransferError } from '@/lib/media-transfer'
import type { TransferUpdate } from '@/lib/media-transfer'
import type { Tables } from '@/lib/database.types'
import type { AdminClient } from '@/lib/supabase'
import { fileSize } from './media-details'

type QueueRow = {
  id: string
  name: string
  sourceBytes: number
  photo: boolean
  stage: TransferUpdate['stage'] | 'Pending' | 'Attaching' | 'Complete' | 'Failed'
  storedBytes?: number
  progress?: number
  error?: string
  retryable?: boolean
  attachmentFailed?: boolean
}

export function UploadQueue({ client, onUploaded, attach, onActivityChange, imagePurpose, disabled = false }: {
  client: AdminClient
  onUploaded?: () => void
  attach?: (asset: Tables<'media_assets'>) => Promise<void>
  onActivityChange?: (active: boolean) => void
  imagePurpose?: 'logo' | 'thumbnail' | 'cover'
  disabled?: boolean
}) {
  const imageOnly = Boolean(imagePurpose)
  const [selectionError, setSelectionError] = useState('')
  const [rows, setRows] = useState<QueueRow[]>([])
  const operations = useRef(new Map<string, { fingerprint: string; transfer: ReturnType<typeof createMediaTransfer>; asset?: Tables<'media_assets'> }>())
  const currentJobs = useRef(new Set<string>())
  const pending = useRef<string[]>([])
  const running = useRef(0)
  const mounted = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const active = rows.some(row => row.stage !== 'Complete' && row.stage !== 'Failed')

  useEffect(() => {
    mounted.current = true
    const jobs = operations.current
    return () => {
      mounted.current = false
      pending.current = []
      jobs.forEach(job => job.transfer.abort())
      jobs.clear()
    }
  }, [])

  useEffect(() => {
    onActivityChange?.(active)
    return () => onActivityChange?.(false)
  }, [active, onActivityChange])

  function update(id: string, patch: Partial<QueueRow>) {
    if (mounted.current) setRows(current => current.map(row => row.id === id ? { ...row, ...patch } : row))
  }

  function processQueue() {
    while (running.current < 3 && pending.current.length) {
      const id = pending.current.shift()
      if (id === undefined) return
      const operation = operations.current.get(id)
      if (!operation) continue
      currentJobs.current.add(id)
      running.current++
      const complete = async () => {
        if (!operation) return
        operation.asset ??= await operation.transfer.run(updateInfo => update(id, { progress: undefined, ...updateInfo }))
        if (attach && mounted.current) {
          update(id, { stage: 'Attaching', progress: undefined })
          try {
            await attach(operation.asset)
          } catch {
            throw new TransferError('Saved in the Media Library. Retry to attach it to this project.', true)
          }
        }
      }
      void complete().then(
        () => {
          operations.current.delete(id)
          if (!mounted.current) return
          update(id, { stage: 'Complete', progress: undefined })
          onUploaded?.()
        },
        error => {
          const retryable = error instanceof TransferError && error.retryable
          if (!retryable) operations.current.delete(id)
          update(id, {
            stage: 'Failed', progress: undefined, retryable, attachmentFailed: Boolean(attach && operation.asset),
            error: error instanceof Error ? error.message : 'The upload failed.',
          })
        },
      ).finally(() => {
        currentJobs.current.delete(id)
        running.current--
        if (mounted.current) processQueue()
      })
    }
  }

  function add(files: FileList | null) {
    if (!files?.length || disabled || (imageOnly && active)) return
    if (imageOnly && (files.length !== 1 || isVideoFile(files[0]))) {
      setSelectionError('Choose one ' + imagePurpose + ' image at a time.')
      return
    }
    setSelectionError('')
    const incoming: QueueRow[] = []
    const fingerprints = new Set([...operations.current.values()].map(job => job.fingerprint))
    for (const file of files) {
      const fingerprint = JSON.stringify([file.name, file.size, file.lastModified, file.type])
      if (fingerprints.has(fingerprint)) continue
      fingerprints.add(fingerprint)
      const id = crypto.randomUUID()
      operations.current.set(id, { fingerprint, transfer: createMediaTransfer(client, file) })
      pending.current.push(id)
      incoming.push({ id, name: file.name, sourceBytes: file.size, photo: !isVideoFile(file), stage: 'Pending' })
    }
    setRows(current => [...current, ...incoming])
    processQueue()
  }

  function retry(id: string) {
    if (disabled || (imageOnly && active) || !operations.current.has(id) || pending.current.includes(id) || currentJobs.current.has(id)) return
    update(id, { stage: 'Pending', error: undefined, retryable: false })
    pending.current.push(id)
    processQueue()
  }

  return <section className="media-uploads" aria-label="Media uploads">
    <div className="media-drop" onDragOver={event => event.preventDefault()} onDrop={event => {
      event.preventDefault()
      add(event.dataTransfer.files)
    }}>
      <UploadCloud aria-hidden="true" />
      <div><h2>{imagePurpose ? 'Upload a ' + imagePurpose : 'Upload media'}</h2>
        <p className="muted">{imageOnly ? 'Choose one image up to 100 MiB. Transparency is preserved.' : 'Drop files here or choose files. Photos are prepared locally up to 100 MiB. MP4 and WebM clips can be up to 24 MiB.'}</p>
        <p className="muted">JPEG, PNG, WebP, Apple ProRAW DNG and HEIC in supported browsers.</p>
      </div>
      <Button type="button" disabled={disabled || (imageOnly && active)} onClick={() => input.current?.click()}>
        {imagePurpose ? 'Choose ' + imagePurpose + ' file' : 'Choose files'}
      </Button>
      <input ref={input} hidden type="file" aria-label={imagePurpose ? 'Choose ' + imagePurpose + ' image' : 'Choose media files'} multiple={!imageOnly}
        accept={'.jpg,.jpeg,.png,.webp,.heic,.heif,.dng' + (imageOnly ? '' : ',.mp4,.webm')} onChange={event => {
          add(event.currentTarget.files)
          event.currentTarget.value = ''
        }} />
    </div>
    {selectionError && <p role="alert" className="form-error">{selectionError}</p>}
    {rows.length > 0 && <div className="media-queue">
      <p aria-live="polite" className="muted">{active ? 'Processing media…' : `${rows.filter(row => row.stage === 'Complete').length} complete, ${rows.filter(row => row.stage === 'Failed').length} failed.`}</p>
      <ul aria-label="Upload queue">
        {rows.map(row => <li key={row.id}>
          <div><strong>{row.name}</strong><p className="muted">Original {fileSize(row.sourceBytes)}{row.storedBytes !== undefined && ` · ${row.photo ? 'Optimized' : 'Stored'} ${fileSize(row.storedBytes)}`}</p></div>
          <div><span>{row.stage}</span>{row.progress !== undefined && <progress max={100} value={row.progress} aria-label={`Upload progress for ${row.name}`} />}
            {row.error && <p className="form-error">{row.error}</p>}</div>
          {row.retryable && <Button variant="outline" size="sm" disabled={disabled || (imageOnly && active)} onClick={() => retry(row.id)}>{row.attachmentFailed ? 'Retry attachment' : 'Retry'}<span className="sr-only"> {row.name}</span></Button>}
        </li>)}
      </ul>
    </div>}
    {!onActivityChange && <UploadNavigationGuard active={active} />}
  </section>
}

function UploadNavigationGuard({ active }: { active: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => active && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    const element = dialog.current
    if (blocker.state === 'blocked' && element && !element.open) element.showModal()
    else if (blocker.state !== 'blocked' && element?.open) element.close()
  }, [blocker.state])

  useBeforeUnload(event => {
    if (active) { event.preventDefault(); event.returnValue = '' }
  })

  return (
    <dialog ref={dialog} className="editor-dialog" aria-labelledby="media-leave" onCancel={event => {
      event.preventDefault()
      if (blocker.state === 'blocked') blocker.reset()
    }}>
      <h2 id="media-leave">Leave during media uploads?</h2>
      <p className="muted">Unfinished uploads and retry information are kept only on this page.</p>
      <div className="editor-actions">
        <Button variant="outline" onClick={() => { if (blocker.state === 'blocked') blocker.reset() }}>Stay here</Button>
        <Button variant="destructive" onClick={() => { if (blocker.state === 'blocked') blocker.proceed() }}>Leave page</Button>
      </div>
    </dialog>
  )
}
