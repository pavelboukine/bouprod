import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { getMediaUrl, mediaBucket, mediaUrlLifetime } from '../src/lib/media-delivery'
import { maxMediaBytes, MediaRegistrationError, registerUploadedMedia, uploadMedia } from '../src/lib/media-upload'
import type { Database } from '../src/lib/database.types'

const api = 'http://127.0.0.1:55321'
const root = fileURLToPath(new URL('../..', import.meta.url))
const fixture = `storage-test-${randomUUID()}`
const password = randomBytes(25).toString('base64url')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jJikAAAAASUVORK5CYII=', 'base64')
const file = new File([png], 'fixture.png', { type: 'image/png' })
const paths = new Set<string>()
const users: string[] = []

function sql(statement: string) {
  return execFileSync('docker', ['exec', '-i', '-u', 'postgres', 'supabase_db_bouprod', 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'], {
    input: statement, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  }).trim()
}

function localStatus() {
  const binding = execFileSync('docker', ['port', 'supabase_kong_bouprod', '8000/tcp'], { encoding: 'utf8' }).trim()
  const db = execFileSync('docker', ['port', 'supabase_db_bouprod', '5432/tcp'], { encoding: 'utf8' }).trim()
  const status = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  if (binding !== '127.0.0.1:55321' || db !== '127.0.0.1:55322' || status.API_URL !== api) {
    throw new Error('Expected the local BOUPROD services.')
  }
  return status
}

function storageClient(key: string, customFetch?: typeof fetch) {
  return createClient<Database>(api, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: customFetch },
  })
}

let status: ReturnType<typeof localStatus>
let privileged: ReturnType<typeof storageClient>
let administrator: ReturnType<typeof storageClient>
let editor: ReturnType<typeof storageClient>
let nonmember: ReturnType<typeof storageClient>
let inactive: ReturnType<typeof storageClient>
let anonymous: ReturnType<typeof storageClient>

async function account(label: string, role?: 'administrator' | 'editor', active = true, client = storageClient(status.PUBLISHABLE_KEY)) {
  const email = `${label}-${fixture}@example.test`
  const created = await privileged.auth.admin.createUser({ email, password, email_confirm: true })
  if (created.error || !created.data.user || !/^[0-9a-f-]{36}$/.test(created.data.user.id)) {
    throw new Error('Could not create a synthetic account.')
  }
  const id = created.data.user.id
  users.push(id)
  if (role) sql(`insert into team_members (user_id,role,is_active) values ('${id}','${role}',${active});`)
  const signIn = await client.auth.signInWithPassword({ email, password })
  if (signIn.error) throw new Error('Could not sign in the synthetic account.')
  return client
}

function newPath(extension = 'png') {
  const name = `assets/${randomUUID()}.${extension}`
  paths.add(name)
  return name
}

async function put(client: ReturnType<typeof storageClient>) {
  const path = newPath()
  const result = await client.storage.from(mediaBucket).upload(path, file, { contentType: file.type, upsert: false })
  expect(result.error).toBeNull()
  return path
}

test.beforeAll(async () => {
  status = localStatus()
  privileged = storageClient(status.SERVICE_ROLE_KEY)
  anonymous = storageClient(status.PUBLISHABLE_KEY)
  administrator = await account('admin', 'administrator')
  editor = await account('editor', 'editor')
  nonmember = await account('nonmember')
  inactive = await account('inactive', 'administrator', false)
})

test.afterAll(async () => {
  if (!privileged) return
  sql(`begin;
    delete from projects where slug like '${fixture}-%';
    delete from event_series where slug = '${fixture}';
    delete from categories where slug = '${fixture}';
    delete from media_assets where storage_bucket = '${mediaBucket}'
      and object_path in ('${[...paths].join("','")}');
    commit;`)
  if (paths.size) {
    const removed = await privileged.storage.from(mediaBucket).remove([...paths])
    if (removed.error) throw new Error('Synthetic object cleanup failed.')
  }
  for (const id of users) {
    const removed = await privileged.auth.admin.deleteUser(id)
    if (removed.error) throw new Error('Synthetic Auth cleanup failed.')
  }
})

test('Storage API enforces role, bucket size, MIME, path, and immutable uploads', async () => {
  const bucket = administrator.storage.from(mediaBucket)
  const first = await put(administrator)
  const second = await put(editor)
  const original = await bucket.download(first)
  expect(original.error).toBeNull()
  expect(Buffer.from(await original.data!.arrayBuffer())).toEqual(png)
  for (const client of [anonymous, nonmember, inactive]) {
    const storage = client.storage.from(mediaBucket)
    expect((await storage.upload(newPath(), file)).error).toBeTruthy()
    expect((await storage.update(first, file)).error).toBeTruthy()
    expect((await storage.remove([first])).data ?? []).toEqual([])
  }
  expect((await bucket.upload(newPath('html'), new Blob(['<html></html>'], { type: 'text/html' }))).error).toBeTruthy()
  expect((await bucket.upload(newPath(), new Blob(['<svg/>'], { type: 'image/svg+xml' }))).error).toBeTruthy()
  const large = new Blob([new Uint8Array(maxMediaBytes + 1)], { type: 'image/png' })
  const oversized = await bucket.upload(newPath(), large)
  expect(oversized.error?.message).toMatch(/size|large|limit/i)
  const wrongPath = `unexpected-${fixture}.png`
  paths.add(wrongPath)
  expect((await bucket.upload(wrongPath, file)).error).toBeTruthy()
  expect((await bucket.upload(first, file)).error).toBeTruthy()
  expect((await bucket.upload(first, file, { upsert: true })).error).toBeTruthy()
  expect((await editor.storage.from(mediaBucket).update(second, file)).error).toBeTruthy()
  expect((await bucket.createSignedUploadUrl(newPath())).error).toBeTruthy()
  expect((await bucket.copy(first, newPath())).error).toBeTruthy()
  for (const client of [administrator, editor]) {
    await client.storage.from(mediaBucket).remove([first])
    expect((await bucket.info(first)).error).toBeNull()
  }
})

test('Public downloads and signing follow project and series visibility', async () => {
  const shared = await put(administrator)
  const draft = await put(editor)
  const archived = await put(editor)
  const hidden = await put(editor)
  const orphan = await put(editor)
  const unregistered = await put(editor)
  const ids = Array.from({ length: 5 }, () => randomUUID())
  const category = randomUUID()
  const series = randomUUID()
  const projects = Array.from({ length: 4 }, () => randomUUID())
  sql(`begin;
    insert into categories (id,slug,name_en,name_fr) values ('${category}','${fixture}','Storage test','Test');
    insert into event_series(id,slug) values ('${series}','${fixture}');
    insert into projects (id,slug,title_en,title_fr,description_en,description_fr,status,category_id,event_series_id) values
      ('${projects[0]}','${fixture}-public','Test','Test','Test','Test','published','${category}',null),
      ('${projects[1]}','${fixture}-draft','Test','Test','Test','Test','draft','${category}',null),
      ('${projects[2]}','${fixture}-archive','Test','Test','Test','Test','archived','${category}',null),
      ('${projects[3]}','${fixture}-edition','Test','Test','Test','Test','published','${category}','${series}');
    insert into media_assets(id,media_type,storage_bucket,object_path)
      values ${[shared,draft,archived,hidden,orphan].map((path, index) => `('${ids[index]}','image','${mediaBucket}','${path}')`).join(',')};
    insert into project_media(project_id,media_asset_id,placement) values
      ('${projects[0]}','${ids[0]}','gallery'), ('${projects[1]}','${ids[0]}','gallery'),
      ('${projects[1]}','${ids[1]}','gallery'), ('${projects[2]}','${ids[2]}','gallery'), ('${projects[3]}','${ids[3]}','gallery');
    commit;`)
  const reference = { storage_bucket: mediaBucket, object_path: shared }
  const start = Date.now()
  const signed = await getMediaUrl(anonymous, reference)
  expect(signed.expiresAt).toBeLessThanOrEqual(Date.now() + mediaUrlLifetime * 1000)
  expect(signed.expiresAt).toBeGreaterThan(start)
  expect((await fetch(signed.url)).ok).toBeTruthy()
  expect((await nonmember.storage.from(mediaBucket).download(shared)).error).toBeNull()
  const listed = await anonymous.storage.from(mediaBucket).list('assets')
  expect(listed.data ?? []).toEqual([])
  for (const client of [anonymous, nonmember, inactive]) {
    for (const path of [draft, archived, hidden, orphan, unregistered]) {
      expect((await client.storage.from(mediaBucket).createSignedUrl(path, 120)).error).toBeTruthy()
      expect((await client.storage.from(mediaBucket).download(path)).error).toBeTruthy()
    }
  }
  expect((await editor.storage.from(mediaBucket).createSignedUrl(draft, 120)).error).toBeNull()
  expect((await administrator.from('media_assets').delete().eq('id', ids[0])).error?.code).toBe('23503')
  await administrator.storage.from(mediaBucket).remove([shared])
  expect((await administrator.storage.from(mediaBucket).info(shared)).error).toBeNull()
  sql(`update projects set status='archived' where id='${projects[0]}';`)
  await expect(getMediaUrl(anonymous, reference)).rejects.toThrow('unavailable')
  expect((await fetch(signed.url)).ok).toBeTruthy()
  const expired = await editor.storage.from(mediaBucket).createSignedUrl(draft, 1)
  expect(expired.error).toBeNull()
  await expect.poll(async () => (await fetch(expired.data!.signedUrl)).ok, { timeout: 6000 }).toBeFalsy()
  expect((await fetch((await getMediaUrl(editor, { ...reference, object_path: draft })).url)).ok).toBeTruthy()
})

test('Client upload validates files, retries registration and deduplicates signing in flight', async () => {
  await expect(uploadMedia(editor, new File(['<html>'], 'bad.html', { type: 'text/html' }))).rejects.toThrow('JPEG')
  await expect(uploadMedia(editor, new File(['<html>'], 'bad.png', { type: 'image/png' }))).rejects.toThrow('file header')
  await expect(uploadMedia(editor, new File([new Uint8Array(maxMediaBytes + 1)], 'big.png', { type: 'image/png' }))).rejects.toThrow('24 MiB')

  let failRegistration = true
  let signRequests = 0
  const client = await account('recovery', 'editor', true, storageClient(status.PUBLISHABLE_KEY, async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.pathname.startsWith('/storage/v1/object/') && init?.method === 'POST') {
      const prefix = `/storage/v1/object/${mediaBucket}/`
      if (url.pathname.startsWith(prefix)) paths.add(url.pathname.slice(prefix.length))
      if (url.pathname.includes('/object/sign/')) signRequests++
    }
    if (failRegistration && url.pathname === '/rest/v1/media_assets' && init?.method === 'POST') {
      return new Response(JSON.stringify({ code: 'TEST', message: 'Synthetic metadata outage' }), {
        status: 400, headers: { 'Content-Type': 'application/json' },
      })
    }
    return fetch(input, init)
  }))
  let failure: unknown
  try { await uploadMedia(client, file) } catch (error) { failure = error }
  expect(failure).toBeInstanceOf(MediaRegistrationError)
  if (!(failure instanceof MediaRegistrationError)) throw new Error('Expected an upload receipt')
  const { receipt } = failure
  expect(paths.has(receipt.path)).toBeTruthy()
  expect(sql(`select count(*) from media_assets where id='${receipt.id}';`)).toBe('0')
  expect((await anonymous.storage.from(mediaBucket).createSignedUrl(receipt.path, 120)).error).toBeTruthy()
  failRegistration = false
  const asset = await registerUploadedMedia(client, receipt)
  expect(asset).toMatchObject({ id: receipt.id, original_filename: file.name, object_path: receipt.path, file_size_bytes: file.size })
  expect(await registerUploadedMedia(client, receipt)).toEqual(asset)
  const urls = await Promise.all([getMediaUrl(client, asset), getMediaUrl(client, asset)])
  expect(urls[0]).toEqual(urls[1])
  expect(signRequests).toBe(1)
})
