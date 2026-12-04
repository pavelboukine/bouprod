import { Upload } from 'tus-js-client'
import { isVideoFile, preparePhoto } from './image-preparation'
import type { ImageStage } from './image-preparation'
import { mediaBucket } from './media-delivery'
import { formats, maxMediaBytes, MediaRegistrationError, registerUploadedMedia, validateMediaFile } from './media-upload'
import type { MediaReceipt } from './media-upload'
import type { AdminClient } from './supabase'

export type TransferStage = ImageStage | 'Uploading' | 'Registering metadata'
export type TransferUpdate = { stage: TransferStage; storedBytes?: number; progress?: number }

const chunkSize = 6 * 1024 * 1024
type Output = { primary: Blob; thumbnail?: Blob; receipt: MediaReceipt }

export class TransferError extends Error {
  readonly retryable: boolean

  constructor(message: string, retryable: boolean) {
    super(message)
    this.retryable = retryable
  }
}

function asTransferError(error: unknown) {
  const detail = error as { status?: number; statusCode?: string; originalResponse?: { getStatus(): number }; message?: string }
  const status = Number(detail?.originalResponse?.getStatus() ?? detail?.status ?? detail?.statusCode ?? 0)
  if ([401, 403].includes(status) || /row-level security|unauthorized|access denied/i.test(detail?.message ?? '')) {
    return new TransferError('Upload permission was denied. Check your team access.', false)
  }
  if (status >= 400 && status < 500 && ![408, 409, 429].includes(status)) {
    return new TransferError('Storage rejected this file. Check the format and 24 MiB stored limit.', false)
  }
  return new TransferError('The transfer was interrupted. Retry to continue.', true)
}

export function createMediaTransfer(client: AdminClient, original: File) {
  const id = crypto.randomUUID()
  const controller = new AbortController()
  let output: Output | undefined
  let primaryDone = false
  let thumbnailDone = false
  let receipt: MediaReceipt | undefined
  let resumable: Upload | undefined
  let source: File | undefined = original

  async function prepare(file: File, report: (update: TransferUpdate) => void): Promise<Output> {
    const image = isVideoFile(file) ? null : await preparePhoto(file, stage => report({ stage }), controller.signal)
    const primary = image?.primary ?? file
    const thumbnail = image?.thumbnail
    const mime = await validateMediaFile(new File([primary], file.name, { type: primary.type }))
    let variant: MediaReceipt['thumbnail']
    if (thumbnail) {
      if (thumbnail.type !== 'image/webp' && thumbnail.type !== 'image/png') throw new Error('Could not encode the thumbnail.')
      if (thumbnail.size > maxMediaBytes) throw new Error('The thumbnail exceeds the 24 MiB storage limit.')
      variant = { mime: thumbnail.type, path: `assets/${id}.thumb.${formats[thumbnail.type].extension}`, size: thumbnail.size }
    }
    return {
      primary, thumbnail,
      receipt: { id, path: `assets/${id}.${formats[mime].extension}`, mime, originalFilename: file.name, size: primary.size,
        width: image?.width, height: image?.height, thumbnail: variant },
    }
  }

  async function upload(blob: Blob, path: string, progress: (amount: number) => void) {
    controller.signal.throwIfAborted()
    const bucket = client.storage.from(mediaBucket)
    // A completed request whose response was lost may already have created the object.
    const existing = await bucket.info(path)
    controller.signal.throwIfAborted()
    if (existing.data) {
      if (existing.data.size === blob.size && existing.data.contentType === blob.type) return
      throw new TransferError('An existing object does not match this file.', false)
    }
    if (blob.size <= chunkSize) {
      const result = await bucket.upload(path, blob, { contentType: blob.type, cacheControl: '120', upsert: false })
      if (result.error) throw asTransferError(result.error)
      return
    }

    const auth = await client.auth.getSession()
    if (!auth.data.session || auth.error) throw new TransferError('Sign in again before retrying this upload.', false)
    const endpoint = new URL('/storage/v1/upload/resumable', import.meta.env.VITE_SUPABASE_URL)
    await new Promise<void>((resolve, reject) => {
      const abort = () => { void resumable?.abort(); reject(controller.signal.reason) }
      const finish = () => controller.signal.removeEventListener('abort', abort)
      controller.signal.addEventListener('abort', abort, { once: true })
      const options = {
        endpoint: endpoint.href, chunkSize, storeFingerprintForResuming: false,
        retryDelays: [0, 1000, 3000], uploadDataDuringCreation: false,
        metadata: { bucketName: mediaBucket, objectName: path, contentType: blob.type, cacheControl: '120' },
        onBeforeRequest: async (request: { setHeader(name: string, value: string): void }) => {
          const { data, error } = await client.auth.getSession()
          if (!data.session || error) throw new TransferError('Sign in again before retrying this upload.', false)
          request.setHeader('Authorization', `Bearer ${data.session.access_token}`)
          request.setHeader('apikey', import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)
        },
        onProgress: (sent: number, total: number) => { if (total) progress(Math.round(sent / total * 100)) },
        onError: (error: Error) => { finish(); reject(error instanceof TransferError ? error : asTransferError(error)) },
        onSuccess: () => { finish(); resumable = undefined; resolve() },
      }
      if (resumable?.url) {
        resumable.options.onProgress = options.onProgress
        resumable.options.onError = options.onError
        resumable.options.onSuccess = options.onSuccess
      } else resumable = new Upload(blob, options)
      resumable.start()
    })
  }

  return {
    abort: () => controller.abort(),
    async run(report: (update: TransferUpdate) => void) {
      if (!receipt) {
        if (!output && source) {
          try {
            output = await prepare(source, report)
          } catch (error) {
            throw new TransferError(error instanceof Error ? error.message : 'File preparation failed.', false)
          }
          source = undefined
        }
        if (!output) throw new Error('This upload has no prepared files.')
        const { primary, thumbnail, receipt: next } = output
        const storedBytes = primary.size + (thumbnail?.size ?? 0)
        report({ stage: 'Uploading', storedBytes })
        try {
          if (!primaryDone) {
            await upload(primary, next.path, progress => report({ stage: 'Uploading', storedBytes, progress }))
            primaryDone = true
          }
          if (!thumbnailDone && thumbnail && next.thumbnail) {
            await upload(thumbnail, next.thumbnail.path, () => {})
            thumbnailDone = true
          }
        } catch (error) {
          throw error instanceof TransferError ? error : asTransferError(error)
        }
        controller.signal.throwIfAborted()
        receipt = next
        output = undefined
      }
      report({ stage: 'Registering metadata' })
      try {
        return await registerUploadedMedia(client, receipt)
      } catch (error) {
        if (error instanceof MediaRegistrationError) {
          const membership = await client.rpc('admin_membership_role')
          if (!membership.error && !membership.data) throw new TransferError('Media registration permission was denied.', false)
          throw new TransferError('The file is stored. Retry to finish registering it.', true)
        }
        throw error
      }
    },
  }
}
