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
    delete from categories where slug in ('${fixture}', '${fixture}-gallery');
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
  const thumbnailId = randomUUID()
  const thumbnail = `assets/${thumbnailId}.thumb.png`
  paths.add(thumbnail)
  expect((await administrator.storage.from(mediaBucket).upload(thumbnail, file, {contentType: 'image/png'})).error).toBeNull()
  const draft = await put(editor)
  const archived = await put(editor)
  const hidden = await put(editor)
  const orphan = await put(editor)
  const unregistered = await put(editor)
  const ids = [thumbnailId, ...Array.from({ length: 4 }, () => randomUUID())]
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
    update media_assets set thumbnail_object_path='${thumbnail}', thumbnail_size_bytes=${file.size} where id='${thumbnailId}';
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
  expect((await anonymous.storage.from(mediaBucket).createSignedUrl(thumbnail,120)).error).toBeNull()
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
  await expect(getMediaUrl(anonymous, { ...reference, object_path: thumbnail })).rejects.toThrow('unavailable')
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

async function openLibrary(page: import('@playwright/test').Page, label: string) {
  await page.goto('/media')
  await expect(page).toHaveURL(/\/sign-in$/)
  await page.getByLabel('Email address').fill(`${label}-${fixture}@example.test`)
  await page.getByLabel('Password', { exact: true }).evaluate((input, value) => {
    ;(input as HTMLInputElement).value = value
  }, password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  if (label === 'nonmember') {
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    return
  }
  await page.getByRole('link', { name: 'Media library', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Media library', exact: true })).toBeVisible()
  page.on('request', request => {
    const url = new URL(request.url())
    const prefix = `/storage/v1/object/${mediaBucket}/`
    if (request.method() === 'POST' && url.pathname.startsWith(prefix)) paths.add(url.pathname.slice(prefix.length))
    if (request.method() === 'POST' && url.pathname.endsWith('/upload/resumable')) {
      const metadata = request.headers()['upload-metadata']
      const entry = metadata?.split(',').find(value => value.trim().startsWith('objectName '))
      if (entry) paths.add(Buffer.from(entry.trim().slice('objectName '.length), 'base64').toString())
    }
  })
}

test('Media library prepares mixed uploads, previews images, edits copy, and protects storage identity', async ({ page }) => {
  await openLibrary(page, 'editor')
  const name = `${fixture}-transparent.png`
  const largeName = `${fixture}-large.png`
  const input = page.getByLabel('Choose media files')
  const browserPng = async (width: number, height: number) => Buffer.from(await page.evaluate(([width, height]) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')!
    context.fillStyle = 'red'
    if (width > 1) context.fillRect(10, 10, 500, 500)
    return canvas.toDataURL('image/png').split(',')[1]
  }, [width, height]), 'base64')
  await input.setInputFiles([
    { name, mimeType: 'image/png', buffer: await browserPng(1, 1) },
    { name: largeName, mimeType: 'image/png', buffer: await browserPng(2400, 4800) },
    { name: `${fixture}-bad.dng`, mimeType: 'image/x-adobe-dng', buffer: Buffer.from('bad') },
    { name: `${fixture}-corrupt.png`, mimeType: 'image/png', buffer: png.subarray(0, 9) },
  ])
  await expect(page.getByText('2 complete, 2 failed.')).toBeVisible()
  await expect(page.getByText('This DNG is damaged or is not an Apple iPhone DNG.')).toBeVisible()
  const records = await editor.from('media_assets').select().in('original_filename', [name, largeName])
  expect(records.error).toBeNull()
  expect(records.data).toHaveLength(2)
  const row = records.data!.find(asset => asset.original_filename === largeName)!
  expect([row.width, row.height]).toEqual([1920, 3840])
  expect(row.thumbnail_object_path).toBeTruthy()
  expect(row.thumbnail_size_bytes).toBeGreaterThan(0)
  for (const asset of records.data!) {
    paths.add(asset.object_path!)
    paths.add(asset.thumbnail_object_path!)
  }
  const thumbnail = await editor.storage.from(mediaBucket).download(row.thumbnail_object_path!)
  expect(thumbnail.error).toBeNull()
  const image = await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const result = [bitmap.width, bitmap.height, context.getImageData(0, 0, 1, 1).data[3]]
    bitmap.close()
    return result
  }, [...new Uint8Array(await thumbnail.data!.arrayBuffer())])
  expect(image).toEqual([320, 640, 0])
  expect((await editor.from('media_assets').update({ object_path: newPath() }).eq('id', row.id)).error?.code).toBe('42501')
  expect((await administrator.from('media_assets').update({ thumbnail_object_path: null }).eq('id', row.id)).error?.code).toBe('42501')
  await page.getByRole('searchbox', { name: 'Search filenames' }).fill(name)
  const card = page.getByRole('button', { name: `Open ${name}` })
  await expect(card).toBeVisible()
  await expect.poll(() => card.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1)
  await card.click()
  await page.getByRole('textbox', { name: 'English alternative text' }).fill('Test photo')
  await page.getByRole('textbox', { name: 'French alternative text' }).fill('Photo test')
  await page.getByRole('textbox', { name: 'Media credit' }).fill('Test credit')
  await page.getByRole('button', { name: 'Save metadata' }).click()
  await expect(page.getByText('Metadata saved.')).toBeVisible()
  const saved = await editor.from('media_assets').select('alt_text_en,alt_text_fr,credits,object_path').eq('id', records.data!.find(asset => asset.original_filename === name)!.id).single()
  expect(saved.data).toMatchObject({ alt_text_en: 'Test photo', alt_text_fr: 'Photo test', credits: 'Test credit' })
  await page.keyboard.press('Escape')
  for (const [width, columns] of [[390, 1], [950, 2], [1280, 3]]) {
    await page.setViewportSize({ width, height: 900 })
    const grid = page.getByRole('list', { name: 'Media assets' })
    expect(await grid.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(columns)
    expect(await page.locator('body').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await page.getByLabel('Media type', { exact: true }).selectOption('video')
  await expect(page.getByText('No matching assets')).toBeVisible()
})

test('Media library retries metadata using the same two stored objects', async ({ page }) => {
  await openLibrary(page, 'admin')
  const name = `${fixture}-recovery.png`
  let uploads = 0
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith(`/storage/v1/object/${mediaBucket}/`)) uploads++
  })
  const registration = /\/rest\/v1\/media_assets\?/
  await page.route(registration, route => route.request().method() === 'POST'
    ? route.fulfill({ status: 400, json: { code: 'TEST', message: 'Synthetic failure' } })
    : route.continue())
  const valid = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png').split(',')[1])
  await page.getByLabel('Choose media files').setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from(valid, 'base64') })
  await expect(page.getByText('The file is stored. Retry to finish registering it.')).toBeVisible()
  expect(uploads).toBe(2)
  await page.unroute(registration)
  await page.getByRole('button', { name: `Retry ${name}` }).click()
  await expect(page.getByText('1 complete, 0 failed.')).toBeVisible()
  expect(uploads).toBe(2)
  expect((await administrator.from('media_assets').select('id', { count: 'exact', head: true }).eq('original_filename', name)).count).toBe(1)
})

test('Media library resumes an interrupted authenticated TUS transfer', async ({ page }) => {
  await openLibrary(page, 'editor')
  const name = `${fixture}-resume.webm`
  const bytes = Buffer.alloc(7 * 1024 * 1024)
  Buffer.from([26, 69, 223, 163]).copy(bytes)
  let interrupted = false
  let progressChunks = 0
  await page.route('**/storage/v1/upload/resumable/**', route => {
    if (route.request().method() === 'PATCH') {
      progressChunks++
      if (!interrupted && Number(route.request().headers()['upload-offset']) > 0) {
        interrupted = true
        return route.abort('connectionreset')
      }
    }
    return route.continue()
  })
  await page.getByLabel('Choose media files').setInputFiles({ name, mimeType: 'video/webm', buffer: bytes })
  await expect(page.getByText('1 complete, 0 failed.')).toBeVisible({ timeout: 20_000 })
  expect(interrupted).toBeTruthy()
  expect(progressChunks).toBeGreaterThanOrEqual(3)
  const uploaded = await editor.from('media_assets').select('object_path,file_size_bytes').eq('original_filename', name).single()
  expect(uploaded.data?.file_size_bytes).toBe(bytes.length)
  if (uploaded.data?.object_path) paths.add(uploaded.data.object_path)
})

test('Media library is protected from signed-in non-members', async ({ page }) => {
  await openLibrary(page, 'nonmember')
  await page.goto('/media')
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expect(page.getByLabel('Choose media files')).toHaveCount(0)
})

test('Media library paginates server results without changing whole-library totals', async ({ page }) => {
  sql(`insert into media_assets (media_type, storage_bucket, object_path, original_filename, file_size_bytes)
    select 'image', 'test-only', '${fixture}-page-'||i||'.png', '${fixture}-page-'||lpad(i::text,2,'0')||'.png', 10
    from generate_series(1,13) i;`)
  try {
    await openLibrary(page, 'admin')
    const totals = page.getByRole('region', { name: 'Media totals' }).locator('.metric-value')
    const expected = sql('select count(*) from public.media_assets;')
    await expect(totals.first()).toHaveText(expected)
    await page.getByRole('searchbox', { name: 'Search filenames' }).fill(fixture + '-page')
    await page.getByLabel('Sort by', { exact: true }).selectOption('filename')
    const cards = page.getByRole('list', { name: 'Media assets' }).getByRole('listitem')
    await expect(cards).toHaveCount(12)
    await expect(cards.first()).toContainText('-page-01.png')
    await page.getByRole('button', { name: 'Next' }).click()
    await expect(cards).toHaveCount(1)
    await expect(cards.first()).toContainText('-page-13.png')
    await expect(totals.first()).toHaveText(expected)
  } finally {
    sql(`delete from media_assets where storage_bucket='test-only' and object_path like '${fixture}-page-%';`)
  }
})

test('Media library plays a stored video and renews its preview when seeking after expiry', async ({ page }) => {
  const name = `${fixture}-playback.webm`
  await openLibrary(page, 'admin')
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 64
    const context = canvas.getContext('2d')!
    const stream = canvas.captureStream(15)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
    const chunks: Blob[] = []
    recorder.ondataavailable = event => chunks.push(event.data)
    const result = new Promise<number[]>(resolve => {
      recorder.onstop = async () => resolve([...new Uint8Array(await new Blob(chunks).arrayBuffer())])
    })
    recorder.start()
    for (let frame = 0; frame < 18; frame++) {
      context.fillStyle = frame % 2 ? 'red' : 'blue'
      context.fillRect(0, 0, 64, 64)
      await new Promise(resolve => setTimeout(resolve, 75))
    }
    recorder.stop()
    stream.getTracks().forEach(track => track.stop())
    return result
  })
  await page.getByLabel('Choose media files').setInputFiles({ name, mimeType: 'video/webm', buffer: Buffer.from(bytes) })
  await expect(page.getByText('1 complete, 0 failed.')).toBeVisible()
  await expect(page.locator('video')).toHaveCount(0)
  const stored = await administrator.from('media_assets').select('object_path').eq('original_filename', name).single()
  expect(stored.error).toBeNull()
  let signRequests = 0
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname ===
      `/storage/v1/object/sign/${mediaBucket}/${stored.data?.object_path}`) signRequests++
  })
  await page.getByRole('button', { name: `Open ${name}` }).click()
  const player = page.getByLabel('Video preview')
  await expect(player).toBeVisible()
  await player.evaluate(async (video: HTMLVideoElement) => { video.muted = true; await video.play() })
  await expect.poll(() => player.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0.2)
  expect(signRequests).toBe(1)
  await page.clock.setFixedTime(new Date(Date.now() + 125_000))
  await player.evaluate((video: HTMLVideoElement) => { video.pause(); video.currentTime = 0.1 })
  await expect.poll(() => signRequests).toBe(2)
  await expect.poll(() => player.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(0)
})

test('An in-flight TUS upload loses access when its editor membership is revoked', async ({ page }) => {
  await openLibrary(page, 'editor')
  const name = `${fixture}-revoked.webm`
  const bytes = Buffer.alloc(7 * 1024 * 1024)
  Buffer.from([26, 69, 223, 163]).copy(bytes)
  const email = `editor-${fixture}@example.test`
  let revoked = false
  await page.route('**/storage/v1/upload/resumable/**', route => {
    if (!revoked && route.request().method() === 'PATCH') {
      sql(`update team_members set is_active=false where user_id=(select id from auth.users where email='${email}');`)
      revoked = true
    }
    return route.continue()
  })
  try {
    await page.getByLabel('Choose media files').setInputFiles({ name, mimeType: 'video/webm', buffer: bytes })
    await expect(page.getByText('0 complete, 1 failed.')).toBeVisible({ timeout: 15_000 })
    expect(revoked).toBeTruthy()
    expect((await administrator.from('media_assets').select('id', { count: 'exact', head: true }).eq('original_filename', name)).count).toBe(0)
  } finally {
    sql(`update team_members set is_active=true where user_id=(select id from auth.users where email='${email}');`)
  }
})

test('Project media uploads, retries attachment, manages shared gallery assets and loads cover thumbnails', async ({ page }) => {
  test.setTimeout(60_000)
  const project = randomUUID()
  const sharedProject = randomUUID()
  const basename = `${fixture}-project-media`
  const imageName = `${basename}.png`
  const videoName = `${basename}.webm`
  const reuseName = `${basename}-reuse.png`
  const reuseId = randomUUID()
  const reusePath = newPath()
  sql(`
    insert into projects(id,slug,title_en) values
      ('${project}','${fixture}-gallery','${fixture} gallery'),
      ('${sharedProject}','${fixture}-shared','${fixture} shared');
    insert into media_assets(id,media_type,storage_bucket,object_path,original_filename,file_size_bytes)
      values ('${reuseId}','image','${mediaBucket}','${reusePath}','${reuseName}',10);
    insert into project_media(project_id,media_asset_id,placement) values ('${sharedProject}','${reuseId}','gallery');
  `)
  await openLibrary(page, 'editor')
  await page.goto(`/projects/${project}`)
  await expect(page.getByRole('heading', { name: 'Project media' })).toBeVisible()
  await page.getByLabel('Venue', { exact: true }).fill('Unsaved venue')
  let uploads = 0
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith(`/storage/v1/object/${mediaBucket}/`)) uploads++
  })
  const rpc = '**/rest/v1/rpc/save_project_media'
  let releaseAttachment!: () => void
  const holdAttachment = new Promise<void>(resolve => { releaseAttachment = resolve })
  await page.route(rpc, async route => {
    await holdAttachment
    await route.fulfill({ status: 400, json: { code: '23514' } })
  }, { times: 1 })
  const image = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 900
    canvas.height = 600
    const context = canvas.getContext('2d')!
    context.fillStyle = '#255b90'
    context.fillRect(0, 0, 900, 600)
    return canvas.toDataURL().split(',')[1]
  }), 'base64')
  const video = Buffer.from([26, 69, 223, 163, 0, 0, 0, 0])
  await page.getByLabel('Choose media files').setInputFiles([
    { name: imageName, mimeType: 'image/png', buffer: image },
    { name: videoName, mimeType: 'video/webm', buffer: video },
  ])
  const row = page.getByRole('list', { name: 'Upload queue' }).getByRole('listitem')
  try {
    await expect(row.getByText('Attaching', { exact: true }).first()).toBeVisible()
    await page.getByRole('link', { name: 'Media library', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Leave during media work?' })).toBeVisible()
    await page.getByRole('button', { name: 'Stay here' }).click()
    await expect(page.getByLabel('Venue', { exact: true })).toHaveValue('Unsaved venue')
  } finally {
    releaseAttachment()
  }
  await expect(page.getByText('1 complete, 1 failed.')).toBeVisible()
  const saved = await editor.from('media_assets').select('id,original_filename,thumbnail_object_path').in('original_filename', [imageName, videoName])
  expect(saved.error).toBeNull()
  expect(saved.data).toHaveLength(2)
  const originalUploads = uploads
  await row.getByRole('button', { name: /Retry attachment/ }).click()
  await expect(page.getByText('2 complete, 0 failed.')).toBeVisible()
  expect(uploads).toBe(originalUploads)
  await expect(page.getByLabel('Venue', { exact: true })).toHaveValue('Unsaved venue')

  const gallery = page.getByRole('list', { name: 'Project gallery' })
  const cover = page.getByRole('list', { name: 'Current cover' })
  await expect(gallery.getByRole('listitem')).toHaveCount(2)
  await gallery.getByRole('listitem').filter({ hasText: imageName }).getByRole('button', { name: 'Set as cover' }).click()
  await expect(cover.getByRole('listitem')).toContainText(imageName)
  await page.getByRole('button', { name: 'Choose cover image' }).click()
  let dialog = page.getByRole('dialog')
  await dialog.getByRole('searchbox').fill(basename)
  await expect(dialog.getByRole('button', { name: imageName, exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: videoName, exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: reuseName, exact: true }).click()
  await dialog.getByRole('button', { name: 'Set cover', exact: true }).click()
  await expect(cover).toContainText(reuseName)
  await page.getByRole('button', { name: 'Clear cover' }).click()
  await expect(page.getByText('No cover image')).toBeVisible()

  const extraNames = ['a', 'b'].map(letter => `${basename}-${letter}.png`)
  sql(`insert into media_assets(media_type,storage_bucket,object_path,original_filename,file_size_bytes) values
    ('image','${mediaBucket}','${newPath()}','${extraNames[0]}',10),
    ('image','${mediaBucket}','${newPath()}','${extraNames[1]}',10);`)
  await page.getByRole('button', { name: 'Select from Media Library' }).click()
  dialog = page.getByRole('dialog')
  await dialog.getByRole('searchbox').fill(basename)
  await expect(dialog.getByRole('button', { name: imageName, exact: true })).toBeDisabled()
  await dialog.getByRole('combobox', { name: 'Media type' }).selectOption('videos')
  await expect(dialog.getByRole('button', { name: videoName, exact: true })).toBeDisabled()
  await dialog.getByRole('combobox', { name: 'Media type' }).selectOption('image')
  for (const name of [reuseName, ...extraNames]) await dialog.getByRole('button', { name, exact: true }).click()
  await dialog.getByRole('button', { name: 'Attach selected (3)' }).click()
  await expect(gallery.getByRole('listitem')).toHaveCount(5)
  const firstItem = gallery.getByRole('listitem').first()
  const firstName = await firstItem.getByRole('button', { name: /^Preview/ }).textContent()
  await page.route(rpc, route => route.fulfill({ status: 400, json: { code: '23514' } }), { times: 1 })
  await firstItem.getByRole('button', { name: /later$/ }).click()
  await expect(page.getByText('Could not save project media. Try again.')).toBeVisible()
  await expect(firstItem).toContainText(firstName!)
  await firstItem.getByRole('button', { name: /later$/ }).click()
  await expect(gallery.getByRole('listitem').nth(1)).toContainText(firstName!)
  await page.reload()
  await expect(gallery.getByRole('listitem').nth(1)).toContainText(firstName!)

  await gallery.getByRole('listitem').filter({ hasText: reuseName }).getByRole('button', { name: 'Remove from project' }).click()
  await expect(gallery.getByRole('listitem')).toHaveCount(4)
  expect(sql(`select count(*) from project_media where media_asset_id='${reuseId}' and project_id='${sharedProject}';`)).toBe('1')
  expect(sql(`select count(*) from media_assets where id='${reuseId}';`)).toBe('1')

  await gallery.getByRole('listitem').filter({ hasText: imageName }).getByRole('button', { name: 'Set as cover' }).click()
  await expect(cover).toContainText(imageName)
  for (const [width, height] of [[1440, 1000], [850, 1000], [390, 844]]) {
    await page.setViewportSize({ width, height })
    const section = page.getByRole('region', { name: 'Project media', exact: true })
    await section.scrollIntoViewIfNeeded()
    expect(await section.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
    if (process.env.BOUPROD_GALLERY_SCREENSHOTS) {
      await section.screenshot({ path: `${process.env.BOUPROD_GALLERY_SCREENSHOTS}/gallery-${width}.png` })
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  const thumbnailPath = saved.data!.find(asset => asset.original_filename === imageName)!.thumbnail_object_path!
  let signed = 0
  await page.route(`**/storage/v1/object/sign/${mediaBucket}/${thumbnailPath}**`, route => {
    if (route.request().method() === 'POST') signed++
    return route.continue()
  })
  await page.route(`**/storage/v1/object/sign/${mediaBucket}/${thumbnailPath}?token=*`, route =>
    route.fulfill({ status: 403, headers: { 'cache-control': 'no-store' }, json: { message: 'Signed URL expired' } }), { times: 1 })
  await page.goto('/projects')
  await page.getByRole('searchbox', { name: 'Search projects' }).fill(fixture)
  await expect(page.getByRole('status').filter({ hasText: '1–2 of 2 projects' })).toBeVisible()
  await page.getByRole('button', { name: 'Grid view' }).click()
  const tile = page.getByRole('list', { name: 'Project cards' }).getByRole('listitem').filter({ hasText: `${fixture} gallery` })
  const thumb = tile.locator('img')
  await expect(thumb).toHaveAttribute('src', new RegExp(thumbnailPath.replaceAll('.', '\\.')))
  await expect.poll(() => thumb.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(640)
  expect(signed).toBe(2)
})

test('Concurrent project-media saves serialize and expose associations only through visible projects', async () => {
  const project = randomUUID()
  const category = randomUUID()
  const assets = [randomUUID(), randomUUID()]
  const cover = assets[0]
  const imagePath = await put(editor)
  const privatePath = await put(editor)
  sql(`
    insert into categories (id,slug,name_en,name_fr) values ('${category}','${fixture}-gallery','Gallery','Galerie');
    insert into projects(id,slug,title_en,title_fr,description_en,description_fr,status,category_id)
      values ('${project}','${fixture}-race','Gallery','Galerie','Gallery','Galerie','published','${category}');
    insert into media_assets(id,media_type,storage_bucket,object_path,original_filename,file_size_bytes) values
      ('${cover}','image','${mediaBucket}','${imagePath}','race-public.png',10),
      ('${assets[1]}','image','${mediaBucket}','${privatePath}','race-private.png',10);
  `)
  try {
    const request = { target_project: project, expected_gallery: [], gallery: [cover], cover }
    for (const client of [anonymous, nonmember, inactive]) {
      expect((await client.rpc('save_project_media', request)).error).toBeTruthy()
    }
    const results = await Promise.all([editor.rpc('save_project_media', request), administrator.rpc('save_project_media', request)])
    expect(results.filter(response => !response.error)).toHaveLength(1)
    expect(results.find(response => response.error)?.error?.code).toBe('40001')
    expect((await anonymous.storage.from(mediaBucket).createSignedUrl(imagePath, 120)).error).toBeNull()
    expect((await anonymous.storage.from(mediaBucket).createSignedUrl(privatePath, 120)).error).toBeTruthy()
    expect((await editor.rpc('save_project_media', { target_project: project, expected_gallery: [cover], expected_cover: cover, gallery: [] })).error).toBeNull()
    expect((await anonymous.storage.from(mediaBucket).createSignedUrl(imagePath, 120)).error).toBeTruthy()
    expect((await editor.storage.from(mediaBucket).download(imagePath)).error).toBeNull()
  } finally {
    sql(`delete from projects where id='${project}'; delete from categories where id='${category}';`)
  }
})
