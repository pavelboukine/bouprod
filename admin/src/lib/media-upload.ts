import { mediaBucket } from './media-delivery'
import type { Tables } from './database.types'
import type { AdminClient } from './supabase'

export const maxMediaBytes = 24 * 1024 * 1024

export const formats = {
  'image/jpeg': { extension: 'jpg', kind: 'image' },
  'image/png': { extension: 'png', kind: 'image' },
  'image/webp': { extension: 'webp', kind: 'image' },
  'video/mp4': { extension: 'mp4', kind: 'video' },
  'video/webm': { extension: 'webm', kind: 'video' },
} as const
type MediaMime = keyof typeof formats

export async function validateMediaFile(file: File): Promise<MediaMime> {
  const mime = file.type as MediaMime
  if (!Object.hasOwn(formats, mime)) throw new Error('Use a JPEG, PNG, WebP, MP4 or WebM file.')
  if (file.size <= 0 || file.size > maxMediaBytes) throw new Error('Choose a non-empty file no larger than 24 MiB.')
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const startsWith = (...bytes: number[]) => bytes.every((byte, index) => header[index] === byte)
  const tag = (offset: number) => String.fromCharCode(...header.slice(offset, offset + 4))
  const matches = {
    'image/jpeg': startsWith(255, 216, 255),
    'image/png': startsWith(137, 80, 78, 71, 13, 10, 26, 10),
    'image/webp': tag(0) === 'RIFF' && tag(8) === 'WEBP',
    'video/mp4': tag(4) === 'ftyp',
    'video/webm': startsWith(26, 69, 223, 163),
  }
  if (!matches[mime]) throw new Error('The file header does not match the selected media format.')
  return mime
}

export type MediaReceipt = {
  id: string
  path: string
  mime: MediaMime
  originalFilename: string
  size: number
  width?: number
  height?: number
  thumbnail?: { path: string; mime: 'image/webp' | 'image/png'; size: number }
}

export class MediaRegistrationError extends Error {
  readonly receipt: MediaReceipt

  constructor(receipt: MediaReceipt) {
    super('The file uploaded, but its media record was not confirmed. Retry registration for this upload.')
    this.name = 'MediaRegistrationError'
    this.receipt = receipt
  }
}

/** Retry a confirmed upload without uploading again or mutating a saved asset. */
export async function registerUploadedMedia(client: AdminClient, receipt: MediaReceipt): Promise<Tables<'media_assets'>> {
  try {
    return await confirmRegistration(client, receipt)
  } catch {
    throw new MediaRegistrationError(receipt)
  }
}

async function confirmRegistration(client: AdminClient, receipt: MediaReceipt): Promise<Tables<'media_assets'>> {
  const format = formats[receipt.mime]
  if (!format || receipt.path !== `assets/${receipt.id}.${format.extension}`) throw new Error('Invalid upload receipt')
  const { data: object, error: infoError } = await client.storage.from(mediaBucket).info(receipt.path)
  if (infoError || !object || object.size !== receipt.size || object.contentType !== receipt.mime) {
    throw new Error('Upload could not be verified')
  }
  if (receipt.thumbnail) {
    const variant = receipt.thumbnail
    if (variant.path !== `assets/${receipt.id}.thumb.${formats[variant.mime].extension}`) throw new Error('Invalid thumbnail path')
    const thumbnail = await client.storage.from(mediaBucket).info(variant.path)
    if (thumbnail.error || thumbnail.data.size !== variant.size || thumbnail.data.contentType !== variant.mime) {
      throw new Error('Thumbnail upload could not be verified')
    }
  }
  const { data, error } = await client.from('media_assets').insert({
    id: receipt.id,
    storage_bucket: mediaBucket,
    object_path: receipt.path,
    media_type: format.kind,
    original_filename: receipt.originalFilename,
    mime_type: receipt.mime,
    file_size_bytes: receipt.size,
    width: receipt.width,
    height: receipt.height,
    thumbnail_object_path: receipt.thumbnail?.path,
    thumbnail_size_bytes: receipt.thumbnail?.size,
  }).select().single()
  if (!error) return data

  if (error.code === '23505') {
    const existing = await client.from('media_assets').select().eq('id', receipt.id).maybeSingle()
    const row = existing.data
    if (!existing.error && row?.storage_bucket === mediaBucket && row.object_path === receipt.path &&
      row.mime_type === receipt.mime && row.file_size_bytes === receipt.size && row.original_filename === receipt.originalFilename &&
      row.thumbnail_object_path === (receipt.thumbnail?.path ?? null) && row.thumbnail_size_bytes === (receipt.thumbnail?.size ?? null) &&
      row.width === (receipt.width ?? null) && row.height === (receipt.height ?? null)) {
      return row
    }
  }
  throw error
}

export async function uploadMedia(client: AdminClient, file: File): Promise<Tables<'media_assets'>> {
  const mime = await validateMediaFile(file)
  const id = crypto.randomUUID()
  const path = `assets/${id}.${formats[mime].extension}`
  try {
    const { error } = await client.storage.from(mediaBucket).upload(path, file, {
      contentType: mime,
      cacheControl: '120',
      upsert: false,
    })
    if (error) throw error
  } catch {
    throw new Error(`Media upload could not be confirmed. No media record was registered. Object path: ${path}`)
  }
  return registerUploadedMedia(client, { id, path, mime, originalFilename: file.name, size: file.size })
}
