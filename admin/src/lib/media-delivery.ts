import type { AdminClient } from './supabase'

export const mediaBucket = 'bouprod-media'
export const mediaUrlLifetime = 120
const pending = new WeakMap<AdminClient, Map<string, Promise<{ url: string; expiresAt: number }>>>()

/** Sign on demand. Request a fresh URL after expiry or a failed fetch. */
export async function getMediaUrl(
  client: AdminClient,
  asset: { storage_bucket: string | null; object_path: string | null },
) {
  if (asset.storage_bucket !== mediaBucket || !asset.object_path) {
    throw new Error('This media has no BOUPROD storage object.')
  }
  const path = asset.object_path
  const session = await client.auth.getSession()
  if (session.error) throw new Error('Media authorization could not be checked.')
  const token = session.data.session?.access_token
  const key = JSON.stringify([token, path])

  let requests = pending.get(client)
  if (!requests) {
    requests = new Map()
    pending.set(client, requests)
  }
  let signing = requests.get(key)
  if (!signing) {
    const activeRequests = requests
    signing = (async () => {
      const expiresAt = Date.now() + mediaUrlLifetime * 1000
      const { data, error } = await client.storage.from(mediaBucket).createSignedUrl(path, mediaUrlLifetime)
      if (error || !data?.signedUrl) throw new Error('This media is unavailable or access was denied.')
      const current = await client.auth.getSession()
      if (current.error || current.data.session?.access_token !== token) {
        throw new Error('Media authorization changed. Request a fresh URL.')
      }
      return { url: data.signedUrl, expiresAt }
    })().finally(() => activeRequests.delete(key))
    requests.set(key, signing)
  }
  return signing
}
