import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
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
  if (label === 'nonmember' || label === 'inactive') {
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

test('Publishing supports saved bilingual previews, project lifecycle and safe deletion', async ({ page }) => {
  test.setTimeout(70_000)
  page.setDefaultTimeout(10000)
  const category = randomUUID()
  const id = randomUUID()
  const cover = randomUUID()
  const gallery = randomUUID()
  const key = fixture + '-publication'
  const title = 'Publication fixture ' + id.slice(0, 8)
  const coverPath = `assets/${cover}.png`
  const galleryPath = `assets/${gallery}.png`
  paths.add(coverPath)
  paths.add(galleryPath)
  const publishedTime = () => sql(`select coalesce(published_at::text,'') from projects where id='${id}';`)
  const visibility = () => anonymous.from('projects').select('id').eq('slug', key).throwOnError()
  const object = anonymous.storage.from(mediaBucket)

  await page.goto(`/projects/${id}/preview`)
  await expect(page).toHaveURL(/\/sign-in$/)
  await openLibrary(page, 'editor')
  const asset = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 300
    const context = canvas.getContext('2d')!
    context.fillStyle = '#416062'
    context.fillRect(0, 0, 400, 300)
    return canvas.toDataURL().split(',')[1]
  }), 'base64')
  for (const path of [coverPath, galleryPath]) {
    expect((await editor.storage.from(mediaBucket).upload(path, asset, { contentType: 'image/png' })).error).toBeNull()
  }
  sql(`begin;
    insert into categories(id,slug,name_en,name_fr) values ('${category}','${fixture}-publication','Publication test','Publication');
    insert into projects(id,slug,title_en,category_id,event_date,end_date,location,attendance)
      values ('${id}','${key}','${title}','${category}','2026-09-01','2026-09-03','Ottawa',125);
    insert into media_assets(id,media_type,storage_bucket,object_path,alt_text_en,alt_text_fr)
      values ('${cover}','image','${mediaBucket}','${coverPath}','Cover artwork','Image de couverture'),
        ('${gallery}','image','${mediaBucket}','${galleryPath}','Gallery artwork','Image de galerie');
    insert into project_media(project_id,media_asset_id,placement,display_order)
      values ('${id}','${cover}','cover',0), ('${id}','${gallery}','gallery',0), ('${id}','${cover}','gallery',1);
    commit;`)
  try {
    await page.goto(`/projects/${id}`)
    const publish = page.getByRole('button', { name: 'Publish project', exact: true })
    await expect(publish).toBeDisabled()
    expect((await editor.from('projects').update({ status: 'published' }).eq('id', id)).error?.code).toBe('23514')
    await page.getByLabel('English description', { exact: true }).fill('Saved English description')
    await page.getByLabel('BOUPROD involvement (English)').fill('Production')
    await page.getByRole('button', { name: 'French', exact: true }).click()
    await page.getByLabel('French title', { exact: true }).fill('Projet de vérification')
    await page.getByLabel('French description', { exact: true }).fill('Description française sauvegardée')
    await page.getByLabel('BOUPROD involvement (French)').fill('Réalisation')
    await expect(publish).toBeDisabled()
    await expect(page.getByText('Save your changes before changing publication status.')).toBeVisible()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(publish).toBeEnabled()
    await page.getByLabel('Include in Featured work').check()
    await expect(publish).toBeDisabled()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(publish).toBeEnabled()
    expect(sql(`select status || '|' || is_featured from projects where id='${id}';`)).toBe('draft|true')
    expect((await visibility()).data).toEqual([])
    expect((await object.createSignedUrl(coverPath,120)).error).toBeTruthy()

    const popup = page.waitForEvent('popup')
    await page.getByRole('link', { name: 'Preview saved project' }).click()
    const preview = await popup
    try {
      await expect(preview.getByRole('heading', { name: 'Administration preview' })).toBeVisible()
      await expect(preview.getByRole('heading', { name: title })).toBeVisible()
      await expect(preview.getByText('Saved English description')).toBeVisible()
      await expect(preview.getByText('Ottawa', { exact: false })).toBeVisible()
      await expect(preview.getByText('Production', { exact: true })).toBeVisible()
      await expect(preview.getByText('125', { exact: false })).toBeVisible()
      await preview.getByRole('button', { name: 'French' }).click()
      await expect(preview.getByRole('heading', { name: 'Projet de vérification' })).toBeVisible()
      await expect(preview.getByText('Description française sauvegardée')).toBeVisible()
      const galleryPreview = preview.getByRole('list', { name: 'Galerie' })
      await galleryPreview.getByRole('listitem').first().scrollIntoViewIfNeeded()
      const images = galleryPreview.getByRole('img')
      await expect(images.nth(0)).toHaveAttribute('alt', 'Image de galerie')
      await expect(images.nth(1)).toHaveAttribute('alt', 'Image de couverture')
      await expect.poll(() => images.first().evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(400)
      for (const width of [1440, 1024, 390]) {
        await preview.setViewportSize({ width, height: 950 })
        expect(await preview.locator('body').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width)
        if (process.env.BOUPROD_PUBLICATION_SCREENSHOTS) {
          await preview.locator('main').screenshot({ path: `${process.env.BOUPROD_PUBLICATION_SCREENSHOTS}/preview-${width}.png` })
        }
      }
    } finally {
      await preview.close()
    }
    await publish.click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Project published.', { exact: true })).toBeVisible()
    await expect(page.getByText('Last published', { exact: false })).toBeVisible()
    const first = publishedTime()
    expect(first).toBeTruthy()
    expect((await visibility()).data).toEqual([{ id }])
    const signed = await object.createSignedUrl(coverPath, 120)
    expect(signed.error).toBeNull()

    await page.getByRole('button', { name: 'Return to draft' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Project returned to draft.')).toBeVisible()
    expect(publishedTime()).toBe(first)
    expect((await visibility()).data).toEqual([])
    expect((await object.createSignedUrl(coverPath, 120)).error).toBeTruthy()
    expect((await fetch(signed.data!.signedUrl)).ok).toBe(true)
    await page.getByRole('button', { name: 'Archive project' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Project archived.')).toBeVisible()
    expect(publishedTime()).toBe(first)

    const version = sql(`select updated_at::text from projects where id='${id}';`)
    const writes = await Promise.all([editor, administrator].map(client => client.from('projects').update({ status: 'published' })
      .eq('id', id).eq('updated_at', version).select('id')))
    expect(writes.every(response => response.error === null)).toBe(true)
    expect(writes.map(response => response.data!.length).sort()).toEqual([0, 1])
    await page.getByRole('button', { name: 'Republish project' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('changed in another session')
    expect(publishedTime()).not.toBe(first)
    await page.reload()
    await expect(page.getByRole('button', { name: 'Delete project' })).toHaveCount(0)
    expect((await editor.from('projects').delete().eq('id', id).select('id')).data).toEqual([])

    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    await openLibrary(page, 'admin')
    await page.goto(`/projects/${id}`)
    await expect(page.getByText('Return this project to draft or archive it before deleting.')).toBeVisible()
    await page.getByRole('button', { name: 'Archive project' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Project archived.')).toBeVisible()
    const archivedAt = publishedTime()
    await page.getByRole('button', { name: 'Republish project' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Project published.', { exact: true })).toBeVisible()
    expect(publishedTime()).not.toBe(archivedAt)
    expect(sql(`select slug from projects where id='${id}';`)).toBe(key)
    await page.getByRole('button', { name: 'Archive project' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await page.getByRole('button', { name: 'Delete project', exact: true }).click()
    await page.getByRole('button', { name: 'Delete permanently' }).click()
    await expect(page).toHaveURL(/\/projects$/)
    expect(sql(`select count(*) from project_media where project_id='${id}';`)).toBe('0')
    expect(sql(`select count(*) from media_assets where id in ('${cover}','${gallery}');`)).toBe('2')
    expect((await editor.storage.from(mediaBucket).download(coverPath)).error).toBeNull()
  } finally {
    sql(`delete from projects where id='${id}'; delete from categories where id='${category}';`)
  }
})

test('Event series publication confirms impact and changes edition REST and Storage visibility', async ({ page }) => {
  test.setTimeout(55_000)
  page.setDefaultTimeout(10000)
  const [category, series, edition, lateEdition, media] = Array.from({ length: 5 }, () => randomUUID())
  const path = await put(editor)
  const marker = 'Series publication ' + series.slice(0, 8)
  const slug = fixture + '-visibility-series'
  sql(`begin;
    insert into categories(id,slug,name_en,name_fr) values ('${category}','${slug}','Series test','Série');
    insert into event_series(id,slug,title_en,title_fr,description_en,description_fr) values
      ('${series}','${slug}','${marker}','Série','Series copy','Texte');
    insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,status,is_featured)
      values ('${edition}','${slug}-edition','Edition','Édition','Copy','Texte','${category}','${series}','published',true),
        ('${lateEdition}','${slug}-late','Another edition','Édition 2','Copy','Texte','${category}','${series}','draft',true);
    insert into media_assets(id,media_type,storage_bucket,object_path) values ('${media}','image','${mediaBucket}','${path}');
    insert into project_media(project_id,media_asset_id,placement) values ('${edition}','${media}','cover');
    commit;`)
  const featured = () => anonymous.from('projects').select('id').eq('event_series_id', series).eq('is_featured', true)
    .order('featured_order', { nullsFirst: false }).order('display_order').order('slug').order('id').throwOnError()
  const object = anonymous.storage.from(mediaBucket)
  try {
    await openLibrary(page, 'editor')
    await page.goto(`/event-series/${series}`)
    await expect(page.getByText('Hidden by series', { exact: true })).toBeVisible()
    expect((await featured()).data).toEqual([])
    expect((await object.createSignedUrl(path,120)).error).toBeTruthy()
    await page.getByRole('button', { name: 'Publish event series', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('1 published edition will become publicly visible.')
    await editor.from('projects').update({ status: 'published' }).eq('id', lateEdition).throwOnError()
    await dialog.getByRole('button', { name: 'Confirm' }).click()
    await expect(page.getByRole('alert')).toContainText('edition count changed')
    await page.getByRole('button', { name: 'Publish event series', exact: true }).click()
    await expect(dialog).toContainText('2 published editions')
    await dialog.getByRole('button', { name: 'Confirm' }).click()
    await expect(page.getByText('Event series published.', { exact: true })).toBeVisible()
    expect((await featured()).data).toEqual([{ id: edition }, { id: lateEdition }])
    expect((await anonymous.from('media_assets').select('id').eq('id', media)).data).toEqual([{ id: media }])
    const signed = await object.createSignedUrl(path, 120)
    expect(signed.error).toBeNull()

    await page.getByRole('button', { name: 'Return to draft' }).click()
    await expect(dialog).toContainText('2 published editions will be hidden')
    await dialog.getByRole('button', { name: 'Confirm' }).click()
    await expect(page.getByText('Event series returned to draft.')).toBeVisible()
    expect((await featured()).data).toEqual([])
    await page.getByRole('button', { name: 'Archive event series' }).click()
    await expect(dialog).toContainText('2 published editions will remain hidden')
    await dialog.getByRole('button', { name: 'Confirm' }).click()
    await expect(page.getByText('Event series archived.')).toBeVisible()
    expect((await anonymous.from('media_assets').select('id').eq('id', media)).data).toEqual([])
    expect((await object.createSignedUrl(path,120)).error).toBeTruthy()
    expect((await fetch(signed.data!.signedUrl)).ok).toBe(true)
    expect(sql(`select count(*) from projects where event_series_id='${series}' and status='published';`)).toBe('2')
    await page.getByRole('button', { name: 'Republish event series' }).click()
    await expect(dialog).toContainText('2 published editions will become publicly visible.')
    await dialog.getByRole('button', { name: 'Confirm' }).click()
    await expect(page.getByText('Event series published.', { exact: true })).toBeVisible()
    expect((await featured()).data).toEqual([{ id: edition }, { id: lateEdition }])
  } finally {
    sql(`delete from projects where id in ('${edition}','${lateEdition}');
      delete from event_series where id='${series}'; delete from categories where id='${category}';`)
  }
})

test('Featured work adds, orders and removes projects independently of the portfolio', async ({ page }) => {
  test.setTimeout(50_000)
  const [category, series, first, second, draft, hidden] = Array.from({ length: 6 }, () => randomUUID())
  const key = fixture + '-featured'
  const coverId = randomUUID()
  const coverPath = `assets/${coverId}.png`
  const thumbnailPath = `assets/${coverId}.thumb.png`
  paths.add(coverPath)
  paths.add(thumbnailPath)
  const marker = 'Featured fixture ' + first.slice(0, 8)
  const external = Number(sql('select count(*) from projects where is_featured;'))
  sql(`begin;
    insert into categories(id,slug,name_en,name_fr) values ('${category}','${key}','Featured test','Sélection');
    insert into event_series(id,slug,title_en) values ('${series}','${key}','Hidden series');
    insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,status,display_order)
      values ('${first}','${key}-first','${marker} first','Projet','Copy','Texte','${category}',null,'published',10),
        ('${second}','${key}-second','${marker} second','Projet','Copy','Texte','${category}',null,'published',20),
        ('${draft}','${key}-draft','${marker} draft',null,null,null,null,null,'draft',30),
        ('${hidden}','${key}-hidden','${marker} hidden','Projet','Copy','Texte','${category}','${series}','published',40);
    commit;`)
  const names = ['first', 'second', 'draft', 'hidden'].map(label => marker + ' ' + label)
  const anonymousFeatured = () => anonymous.from('projects').select('id').like('slug', key + '-%').eq('is_featured', true)
    .order('featured_order', { nullsFirst: false }).order('display_order').order('slug').order('id').throwOnError()
  try {
    await openLibrary(page, 'editor')
    const thumbnail = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 160
      canvas.height = 90
      const context = canvas.getContext('2d')!
      context.fillStyle = '#4e3b63'
      context.fillRect(0, 0, 160, 90)
      return canvas.toDataURL().split(',')[1]
    }), 'base64')
    for (const path of [coverPath, thumbnailPath]) {
      expect((await editor.storage.from(mediaBucket).upload(path, thumbnail, { contentType: 'image/png' })).error).toBeNull()
    }
    sql(`insert into media_assets(id,media_type,storage_bucket,object_path,thumbnail_object_path,thumbnail_size_bytes)
      values ('${coverId}','image','${mediaBucket}','${coverPath}','${thumbnailPath}',${thumbnail.length});
      insert into project_media(project_id,media_asset_id,placement) values ('${first}','${coverId}','cover');`)
    if (external) {
      // Keep this browser fixture isolated when a workspace already has a curated selection.
      // The transaction itself is independently exercised by pgTAP against the full selection.
      const ids = [first, second, draft, hidden]
      await page.route('**/rest/v1/projects?**', route => {
        const url = new URL(route.request().url())
        if (route.request().method() === 'GET') url.searchParams.set('id', `in.(${ids.join(',')})`)
        return route.continue({ url: url.toString() })
      })
      await page.route('**/rest/v1/rpc/save_featured_projects', route => {
        const { desired_order: desired } = route.request().postDataJSON() as { desired_order: string[] }
        expect(desired.every(id => ids.includes(id))).toBe(true)
        sql(`update projects set featured_order=null,is_featured=false where id in (${ids.map(id => "'" + id + "'").join(',')});
          ${desired.map((id, index) => `update projects set is_featured=true,featured_order=${index} where id='${id}';`).join('\n')}`)
        return route.fulfill({ status: 204 })
      })
    }
    await page.getByRole('link', { name: 'Projects', exact: true }).click()
    await page.getByRole('link', { name: 'Featured work', exact: true }).click()
    for (const name of names) {
      await page.getByRole('button', { name: 'Add project', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('searchbox').fill(marker)
      await dialog.getByRole('button', { name: `Add ${name} to Featured work`, exact: true }).click()
      await expect(page.getByRole('link', { name, exact: true })).toBeVisible()
    }
    const entries = page.getByRole('list', { name: 'Featured projects' }).getByRole('listitem')
    await expect(entries).toHaveCount(4)
    const image = entries.first().locator('img')
    await expect(image).toHaveAttribute('src', new RegExp(coverId + '\\.thumb\\.png'))
    await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(160)
    await expect(entries.nth(2)).toContainText('Private')
    await expect(entries.nth(3)).toContainText('Hidden by series')
    expect((await anonymousFeatured()).data).toEqual([{ id: first }, { id: second }])

    await page.route('**/rest/v1/rpc/save_featured_projects', route =>
      route.fulfill({ status: 409, json: { code: '40001' } }), { times: 1 })
    await page.getByRole('button', { name: `Move ${names[1]} earlier` }).click()
    await expect(page.getByRole('alert')).toContainText('changed in another session')
    await expect(entries.first()).toContainText(names[0])
    await page.getByRole('button', { name: `Move ${names[1]} earlier` }).click()
    await expect(entries.first()).toContainText(names[1])
    expect((await anonymousFeatured()).data).toEqual([{ id: second }, { id: first }])
    expect(sql(`select string_agg(display_order::text,',' order by display_order) from projects where slug like '${key}-%';`)).toBe('10,20,30,40')

    await page.reload()
    await expect(entries.first()).toContainText(names[1])
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 950 })
      expect(await page.locator('body').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width)
      if (process.env.BOUPROD_PUBLICATION_SCREENSHOTS) {
        await page.locator('main').screenshot({ path: `${process.env.BOUPROD_PUBLICATION_SCREENSHOTS}/featured-${width}.png` })
      }
    }
    await page.getByRole('button', { name: `Remove ${names[1]} from Featured work` }).click()
    await expect(entries).toHaveCount(3)
    expect((await anonymousFeatured()).data).toEqual([{ id: first }])
    expect(sql(`select status from projects where id='${second}';`)).toBe('published')
  } finally {
    sql(`delete from projects where slug like '${key}-%'; delete from event_series where id='${series}'; delete from categories where id='${category}';`)
  }
})

test('Organization editor reuses transparent logos and protects publication, editing and deletion', async ({ page }) => {
  test.setTimeout(75_000)
  page.setDefaultTimeout(10000)
  const marker = 'Organization fixture ' + randomUUID().slice(0, 8)
  const name = fixture + '-logo.png'
  const replacementName = fixture + '-replacement.png'
  const replacement = randomUUID()
  const replacementPath = `assets/${replacement}.png`
  const project = randomUUID()
  const category = randomUUID()
  paths.add(replacementPath)
  let id = ''
  const bucket = anonymous.storage.from(mediaBucket)

  await openLibrary(page, 'editor')
  try {
    await page.getByRole('link', { name: 'Partners & Clients', exact: true }).click()
    await page.getByRole('link', { name: 'New organization' }).click()
    await page.getByLabel('Organization name').fill(marker)
    await page.getByLabel('Website', { exact: true }).fill('javascript:alert(1)')
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page.getByRole('alert')).toContainText('HTTP or HTTPS')
    await page.getByLabel('Website', { exact: true }).fill('https://example.test/partner')
    await page.getByLabel('English description').fill('English company copy')
    await page.getByRole('button', { name: 'French', exact: true }).click()
    await page.getByLabel('French description').fill('Description française')

    const png = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 120
      canvas.height = 80
      const context = canvas.getContext('2d')!
      context.fillStyle = '#236897'
      context.fillRect(20, 20, 80, 40)
      return canvas.toDataURL().split(',')[1]
    }), 'base64')
    await page.getByLabel('Choose logo image').setInputFiles({ name, mimeType: 'image/png', buffer: png })
    await expect(page.getByText('1 complete, 0 failed.')).toBeVisible()
    await expect(page.getByText('Light background')).toBeVisible()
    await expect(page.getByText('Dark background')).toBeVisible()
    if (process.env.BOUPROD_ORG_SCREENSHOTS) {
      await expect(page.locator('.logo-surfaces img')).toHaveCount(2)
      for (const width of [1440, 1024, 390]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await page.locator('body').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width)
        expect(await page.locator('.logo-surfaces img').evaluateAll(images => images.every(image => {
          const preview = image.parentElement!.getBoundingClientRect()
          const bounds = image.getBoundingClientRect()
          return bounds.top >= preview.top - 1 && bounds.bottom <= preview.bottom + 1
        }))).toBe(true)
        await page.locator('.logo-surfaces').screenshot({ path: `${process.env.BOUPROD_ORG_SCREENSHOTS}/logos-${width}.png` })
      }
      await page.setViewportSize({ width: 1280, height: 900 })
    }
    const asset = await editor.from('media_assets').select('id,object_path,thumbnail_object_path').eq('original_filename', name).single().throwOnError()
    const original = asset.data!
    const object = await editor.storage.from(mediaBucket).download(original.object_path!)
    expect(object.error).toBeNull()
    const bytes = Buffer.from(await object.data!.arrayBuffer()).toString('base64')
    const alpha = await page.evaluate(async ({ bytes, type }) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), char => char.charCodeAt(0))], { type }))
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const context = canvas.getContext('2d')!
      context.drawImage(bitmap, 0, 0)
      bitmap.close()
      return [context.getImageData(0, 0, 1, 1).data[3], context.getImageData(40, 40, 1, 1).data[3]]
    }, { bytes, type: object.data!.type })
    expect(alpha).toEqual([0, 255])
    await page.getByLabel('Include on the homepage').check()
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page.getByRole('heading', { name: marker, exact: true })).toBeVisible()
    id = new URL(page.url()).pathname.split('/').at(-1)!
    expect(id).toMatch(/^[a-f0-9-]{36}$/)
    expect((await anonymous.from('organizations').select('id').eq('id', id)).data).toEqual([])
    expect((await bucket.createSignedUrl(original.object_path!, 120)).error).toBeTruthy()
    expect((await bucket.createSignedUrl(original.thumbnail_object_path!, 120)).error).toBeTruthy()
    await expect(page.getByRole('button', { name: 'Delete organization' })).toHaveCount(0)

    await editor.storage.from(mediaBucket).upload(replacementPath, png, { contentType: 'image/png' })
    sql(`insert into media_assets(id,media_type,storage_bucket,object_path,original_filename)
      values ('${replacement}','image','${mediaBucket}','${replacementPath}','${replacementName}');`)
    const choose = page.getByRole('button', { name: 'Select logo from Media Library' })
    await choose.click()
    const picker = page.getByRole('dialog')
    await picker.getByRole('searchbox', { name: 'Search filenames' }).fill(replacementName)
    await picker.getByRole('button', { name: replacementName, exact: true }).click()
    await picker.getByRole('button', { name: 'Use logo' }).click()
    await expect(page.getByText('Save your changes before changing publication status.')).toBeVisible()
    await page.locator('main').getByRole('link', { name: 'Partners & Clients', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Discard unsaved changes?' })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Changes saved.')).toBeVisible()
    expect(sql(`select logo_asset_id from organizations where id='${id}';`)).toBe(replacement)
    expect((await editor.storage.from(mediaBucket).download(original.object_path!)).error).toBeNull()
    await page.getByRole('button', { name: 'Clear logo' }).click()
    await expect(page.getByText('No logo selected.')).toBeVisible()
    await choose.click()
    await picker.getByRole('searchbox', { name: 'Search filenames' }).fill(name)
    await picker.getByRole('button', { name, exact: true }).click()
    await picker.getByRole('button', { name: 'Use logo' }).click()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Changes saved.')).toBeVisible()
    await page.getByRole('button', { name: 'Publish organization', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Organization published.')).toBeVisible()
    const featured = await anonymous.from('organizations')
      .select('id,logo:media_assets!organizations_logo_asset_id_fkey(object_path,thumbnail_object_path)')
      .eq('id', id).eq('is_featured', true).order('featured_order', { nullsFirst: false }).order('name').throwOnError()
    expect(featured.data).toEqual([{ id, logo: { object_path: original.object_path, thumbnail_object_path: original.thumbnail_object_path } }])
    const old = await bucket.createSignedUrl(original.object_path!, 120)
    expect(old.error).toBeNull()
    expect((await bucket.createSignedUrl(original.thumbnail_object_path!, 120)).error).toBeNull()
    expect((await bucket.createSignedUrl(replacementPath, 120)).error).toBeTruthy()

    await page.getByLabel('Organization name').fill(marker + ' unsaved')
    await administrator.from('organizations').update({ description_en: 'Concurrent change' }).eq('id', id).throwOnError()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByRole('alert')).toContainText('changed in another session')
    await expect(page.getByLabel('Organization name')).toHaveValue(marker + ' unsaved')
    await page.reload()
    await page.getByRole('button', { name: 'Archive organization' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Organization archived.')).toBeVisible()
    expect((await bucket.createSignedUrl(original.object_path!, 120)).error).toBeTruthy()
    expect((await bucket.createSignedUrl(original.thumbnail_object_path!, 120)).error).toBeTruthy()
    expect((await fetch(old.data!.signedUrl)).ok).toBe(true)

    sql(`insert into categories(id,slug,name_en,name_fr) values ('${category}','${fixture}-org-shared','Test','Essai');
      insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,status)
        values ('${project}','${fixture}-org-shared','Test','Essai','Copy','Texte','${category}','published');
      insert into project_media(project_id,media_asset_id,placement) values ('${project}','${original.id}','gallery');`)
    expect((await bucket.createSignedUrl(original.object_path!, 120)).error).toBeNull()
    expect((await bucket.createSignedUrl(original.thumbnail_object_path!, 120)).error).toBeNull()
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    await openLibrary(page, 'admin')
    await page.goto('/organizations/' + id)
    await page.getByRole('button', { name: 'Delete organization' }).click()
    await page.getByRole('button', { name: 'Delete permanently' }).click()
    await expect(page).toHaveURL(/\/organizations$/)
    expect((await editor.storage.from(mediaBucket).download(original.object_path!)).error).toBeNull()
  } finally {
    sql(`delete from projects where id='${project}'; delete from categories where id='${category}';
      ${id ? `delete from organizations where id='${id}';` : `delete from organizations where name='${marker}';`}`)
  }
})

test('Project organization roles are explicit, reusable and protected from stale edits', async ({ page }) => {
  test.setTimeout(65_000)
  page.setDefaultTimeout(10000)
  const [organization, second, category, series, project, hidden] = Array.from({ length: 6 }, () => randomUUID())
  const marker = 'Association fixture ' + organization.slice(0, 8)
  const key = fixture + '-association'
  sql(`begin;
    insert into organizations(id,name,status) values ('${organization}','${marker} one','published'),('${second}','${marker} two','draft');
    insert into categories(id,slug,name_en,name_fr) values ('${category}','${key}','Test','Essai');
    insert into event_series(id,slug) values ('${series}','${key}');
    insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,status)
      values ('${project}','${key}-public','Public project','Projet public','Copy','Texte','${category}',null,'published'),
        ('${hidden}','${key}-edition','Edition','Édition','Copy','Texte','${category}','${series}','published');
    insert into project_organizations(project_id,organization_id,relationship) values ('${hidden}','${organization}','venue_partner');
    commit;`)
  const publicLinks = () => anonymous.from('project_organizations').select('project_id,relationship,organizations(name)')
    .in('project_id', [project, hidden]).order('display_order').throwOnError()

  try {
    expect((await publicLinks()).data).toEqual([])
    await openLibrary(page, 'editor')
    await page.goto('/projects/' + project)
    await page.getByLabel('Venue', { exact: true }).fill('Unsaved venue')
    await page.getByText('Partners & Sponsors', { exact: true }).click()
    const select = page.getByRole('button', { name: 'Select organization', exact: true })
    const picker = page.getByRole('dialog')
    for (const [name, relationship] of [[marker + ' one', 'sponsor'], [marker + ' two', 'client']]) {
      await select.click()
      await picker.getByRole('searchbox').fill(marker)
      if (relationship === 'client') await expect(picker.getByRole('button', { name: 'Add ' + marker + ' one' })).toBeDisabled()
      await picker.getByRole('button', { name: 'Add ' + name, exact: true }).click()
      await expect(page.getByRole('button', { name: 'Add association' })).toBeDisabled()
      await page.getByLabel('Relationship', { exact: true }).selectOption(relationship)
      await page.getByRole('button', { name: 'Add association' }).click()
      await expect(page.getByRole('list', { name: 'Project organizations' }).getByText(name, { exact: true })).toBeVisible()
    }
    await expect(page.getByLabel('Venue', { exact: true })).toHaveValue('Unsaved venue')
    expect((await publicLinks()).data).toEqual([{ project_id: project, relationship: 'sponsor', organizations: { name: marker + ' one' } }])
    const sponsors = await anonymous.from('projects').select('slug,project_organizations!inner(relationship,organizations(name))')
      .eq('slug', key + '-edition').eq('project_organizations.relationship', 'venue_partner').throwOnError()
    expect(sponsors.data).toEqual([])

    const links = page.getByRole('list', { name: 'Project organizations' }).getByRole('listitem')
    await administrator.from('project_organizations').update({ relationship: 'production_partner' })
      .eq('project_id', project).eq('organization_id', organization).throwOnError()
    await page.getByRole('button', { name: `Move ${marker} two earlier` }).click()
    await expect(page.getByText('Project organizations changed in another session.', { exact: false })).toBeVisible()
    await expect(page.getByLabel(`Relationship for ${marker} one`)).toHaveValue('production_partner')
    await page.getByRole('button', { name: `Move ${marker} two earlier` }).click()
    await expect(links.first()).toContainText(marker + ' two')
    await page.getByLabel(`Relationship for ${marker} one`).selectOption('sponsor')
    await expect(page.getByText('Project organizations saved.')).toBeVisible()
    await expect(page.getByLabel('Venue', { exact: true })).toHaveValue('Unsaved venue')
    await page.getByRole('button', { name: `Remove ${marker} one from project` }).click()
    await expect(links).toHaveCount(1)
    expect(sql(`select relationship from project_organizations where project_id='${hidden}' and organization_id='${organization}';`)).toBe('venue_partner')
    expect((await administrator.from('organizations').delete().eq('id', organization)).error?.code).toBe('23503')
    expect((await editor.from('organizations').select('id').eq('id', organization)).data).toEqual([{ id: organization }])
    expect((await publicLinks()).data).toEqual([])
  } finally {
    sql(`delete from projects where id in ('${project}','${hidden}'); delete from event_series where id='${series}';
      delete from categories where id='${category}'; delete from organizations where id in ('${organization}','${second}');`)
  }
})

test('Homepage organization selection orders published entries and keeps drafts private', async ({ page }) => {
  test.setTimeout(55_000)
  const ids = Array.from({ length: 3 }, () => randomUUID())
  const marker = 'Homepage fixture ' + ids[0].slice(0, 8)
  const names = ['one', 'two', 'three'].map(label => marker + ' ' + label)
  const external = Number(sql('select count(*) from organizations where is_featured;'))
  sql(`insert into organizations(id,name,status) values ${ids.map((id, i) =>
    `('${id}','${names[i]}','${i === 2 ? 'draft' : 'published'}')`).join(',')};`)
  const publicHomepage = () => anonymous.from('organizations').select('id,name,logo:media_assets!organizations_logo_asset_id_fkey(object_path)')
    .in('id', ids).eq('is_featured', true).eq('status', 'published').order('featured_order', { nullsFirst: false }).order('name').order('id').throwOnError()
  try {
    await openLibrary(page, 'editor')
    if (external) {
      // The global reorder transaction is covered by pgTAP. Scope browser fixtures
      // to these records when the user's homepage already has a selection.
      await page.route('**/rest/v1/organizations?**', route => {
        const url = new URL(route.request().url())
        if (route.request().method() === 'GET') url.searchParams.set('id', `in.(${ids.join(',')})`)
        return route.continue({ url: url.toString() })
      })
      await page.route('**/rest/v1/rpc/save_featured_organizations', route => {
        const { desired_order: desired } = route.request().postDataJSON() as { desired_order: string[] }
        expect(desired.every(id => ids.includes(id))).toBe(true)
        sql(`update organizations set featured_order=null,is_featured=false where id in (${ids.map(id => "'" + id + "'").join(',')});
          ${desired.map((id, index) => `update organizations set is_featured=true,featured_order=${index} where id='${id}';`).join('\n')}`)
        return route.fulfill({ status: 204 })
      })
    }
    await page.getByRole('link', { name: 'Partners & Clients', exact: true }).click()
    const search = page.getByRole('searchbox', { name: 'Search organizations' })
    await search.fill(names[0])
    const cards = page.getByRole('list', { name: 'Organizations', exact: true }).getByRole('listitem')
    await expect(cards).toHaveCount(1)
    await page.getByLabel('Status', { exact: true }).selectOption('draft')
    await expect(page.getByText('No matching organizations.')).toBeVisible()
    await page.getByLabel('Status', { exact: true }).selectOption('published')
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(cards).toHaveCount(1)
      const box = await cards.first().boundingBox()
      expect(box?.width).toBeLessThanOrEqual(336)
      expect(await page.locator('body').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width)
      if (process.env.BOUPROD_ORG_SCREENSHOTS) await page.locator('main').screenshot({ path: `${process.env.BOUPROD_ORG_SCREENSHOTS}/organizations-${width}.png` })
    }
    await page.getByRole('link', { name: 'Homepage organizations', exact: true }).click()
    for (const name of names) {
      await page.getByRole('button', { name: 'Add organization', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('searchbox').fill(marker)
      await dialog.getByRole('button', { name: 'Add ' + name, exact: true }).click()
      await expect(page.getByRole('link', { name, exact: true })).toBeVisible()
    }
    const entries = page.getByRole('list', { name: 'Featured organizations' }).getByRole('listitem')
    await expect(entries).toHaveCount(3)
    expect((await publicHomepage()).data?.map(row => row.id)).toEqual(ids.slice(0, 2))
    await page.route('**/rest/v1/rpc/save_featured_organizations', route =>
      route.fulfill({ status: 409, json: { code: '40001' } }), { times: 1 })
    await page.getByRole('button', { name: `Move ${names[1]} earlier` }).click()
    await expect(page.getByRole('alert')).toContainText('changed in another session')
    await expect(entries.first()).toContainText(names[0])
    await page.getByRole('button', { name: `Move ${names[1]} earlier` }).click()
    await expect(entries.first()).toContainText(names[1])
    await page.reload()
    await expect(entries.first()).toContainText(names[1])
    expect((await publicHomepage()).data?.map(row => row.id)).toEqual([ids[1], ids[0]])
    await page.getByRole('button', { name: `Remove ${names[1]} from homepage` }).click()
    await expect(entries).toHaveCount(2)
    expect((await publicHomepage()).data?.map(row => row.id)).toEqual([ids[0]])
    expect(sql(`select status from organizations where id='${ids[2]}';`)).toBe('draft')
  } finally {
    sql(`delete from organizations where id in (${ids.map(id => "'" + id + "'").join(',')});`)
  }
})

test('DJ set thumbnails reuse media and follow set and project visibility in Storage', async ({ page }) => {
  test.setTimeout(70_000)
  page.setDefaultTimeout(10000)
  await page.route('https://i.ytimg.com/**', route => route.fulfill({ status: 404 }))
  await page.route('https://*.youtube-nocookie.com/**', route => route.abort())
  const [category, series, project, set, replacement] = Array.from({ length: 5 }, () => randomUUID())
  const video = randomBytes(8).toString('base64url')
  const key = fixture + '-music'
  const title = 'DJ thumbnail fixture ' + set.slice(0, 8)
  const filename = fixture + '-set.png'
  const replacementName = fixture + '-replacement-set.png'
  const replacementPath = `assets/${replacement}.png`
  const bucket = anonymous.storage.from(mediaBucket)
  paths.add(replacementPath)
  sql(`begin;
    insert into categories(id,slug,name_en,name_fr) values ('${category}','${key}','Test','Essai');
    insert into event_series(id,slug,title_en,title_fr,description_en,description_fr)
      values ('${series}','${key}','Series','Série','Copy','Texte');
    insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,status)
      values ('${project}','${key}','${title} project','Édition','Copy','Texte','${category}','${series}','published');
    insert into dj_sets(id,title,youtube_video_id,project_id,is_featured) values ('${set}','${title}','${video}','${project}',true);
    commit;`)
  const publicSet = () => anonymous.from('dj_sets').select('id,project_id,thumbnail:media_assets!dj_sets_thumbnail_asset_id_fkey(object_path,thumbnail_object_path)')
    .eq('id', set).throwOnError()

  try {
    await openLibrary(page, 'editor')
    await page.goto('/music/' + set)
    await page.getByText('Custom thumbnail', { exact: true }).click()
    const png = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 480
      canvas.height = 270
      const context = canvas.getContext('2d')!
      context.fillStyle = '#375962'
      context.fillRect(0, 0, 480, 270)
      return canvas.toDataURL().split(',')[1]
    }), 'base64')
    await page.getByLabel('Choose thumbnail image').setInputFiles({ name: filename, mimeType: 'image/png', buffer: png })
    await expect(page.getByText('1 complete, 0 failed.')).toBeVisible()
    const registered = (await editor.from('media_assets').select('id,object_path,thumbnail_object_path')
      .eq('original_filename', filename).single().throwOnError()).data!
    expect(registered.thumbnail_object_path).toBeTruthy()
    const stored = await editor.storage.from(mediaBucket).download(registered.object_path!)
    expect(stored.error).toBeNull()
    await expect(page.locator('.music-custom-preview img')).toHaveCount(1)
    if (process.env.BOUPROD_MUSIC_SCREENSHOTS) {
      for (const width of [1440, 1024, 390]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await page.locator('body').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width)
        await page.locator('main').screenshot({ path: `${process.env.BOUPROD_MUSIC_SCREENSHOTS}/music-editor-${width}.png` })
      }
      await page.setViewportSize({ width: 1280, height: 900 })
    }
    const save = page.getByRole('button', { name: 'Save changes' })
    await save.click()
    await expect(page.getByText('Changes saved.')).toBeVisible()
    expect((await publicSet()).data).toEqual([])
    expect((await bucket.createSignedUrl(registered.object_path!, 120)).error).toBeTruthy()
    expect((await bucket.createSignedUrl(registered.thumbnail_object_path!, 120)).error).toBeTruthy()

    expect((await editor.storage.from(mediaBucket).upload(replacementPath, png, { contentType: 'image/png' })).error).toBeNull()
    sql(`insert into media_assets(id,media_type,storage_bucket,object_path,original_filename)
      values ('${replacement}','image','${mediaBucket}','${replacementPath}','${replacementName}');`)
    const choose = page.getByRole('button', { name: 'Select thumbnail from Media Library' })
    const picker = page.getByRole('dialog')
    const select = async (name: string) => {
      await choose.click()
      await picker.getByRole('searchbox', { name: 'Search filenames' }).fill(name)
      await picker.getByRole('button', { name, exact: true }).click()
      await picker.getByRole('button', { name: 'Use thumbnail' }).click()
    }

    await select(replacementName)
    await save.click()
    await expect(page.getByText('Changes saved.')).toBeVisible()
    expect(sql(`select thumbnail_asset_id from dj_sets where id='${set}';`)).toBe(replacement)
    await page.getByRole('button', { name: 'Clear custom thumbnail' }).click()
    await save.click()
    await expect(page.getByText('Changes saved.')).toBeVisible()
    expect(sql(`select thumbnail_asset_id is null from dj_sets where id='${set}';`)).toBe('t')
    await expect(page.getByRole('region', { name: 'Video preview' }).locator('.music-thumbnail svg')).toHaveCount(1)
    expect((await editor.storage.from(mediaBucket).download(replacementPath)).error).toBeNull()

    await select(filename)
    await save.click()
    await expect(page.getByText('Changes saved.')).toBeVisible()
    await page.getByRole('button', { name: 'Publish DJ set', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Hidden by project', { exact: true })).toBeVisible()
    expect((await publicSet()).data).toEqual([])
    expect((await bucket.createSignedUrl(registered.thumbnail_object_path!, 120)).error).toBeTruthy()

    sql(`update event_series set status='published' where id='${series}';`)
    expect((await publicSet()).data).toEqual([{ id: set, project_id: project, thumbnail: {
      object_path: registered.object_path, thumbnail_object_path: registered.thumbnail_object_path,
    } }])
    const old = await bucket.createSignedUrl(registered.object_path!, 120)
    expect(old.error).toBeNull()
    expect((await bucket.createSignedUrl(registered.thumbnail_object_path!,120)).error).toBeNull()
    expect((await bucket.createSignedUrl(replacementPath,120)).error).toBeTruthy()
    await page.getByRole('button', { name: 'Archive DJ set' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('DJ set archived.')).toBeVisible()
    expect((await publicSet()).data).toEqual([])
    expect((await bucket.createSignedUrl(registered.object_path!,120)).error).toBeTruthy()
    expect((await bucket.createSignedUrl(registered.thumbnail_object_path!,120)).error).toBeTruthy()
    expect((await fetch(old.data!.signedUrl)).ok).toBe(true)

    sql(`insert into project_media(project_id,media_asset_id,placement) values ('${project}','${registered.id}','gallery');`)
    expect((await bucket.createSignedUrl(registered.object_path!,120)).error).toBeNull()
    expect((await bucket.createSignedUrl(registered.thumbnail_object_path!,120)).error).toBeNull()

    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    await openLibrary(page, 'admin')
    await page.goto('/projects/' + project)
    await page.getByRole('button', { name: 'Archive project' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Project archived.')).toBeVisible()
    await page.getByRole('button', { name: 'Delete project', exact: true }).click()
    await page.getByRole('button', { name: 'Delete permanently' }).click()
    await expect(page.getByRole('alert')).toContainText('DJ sets reference this project')
    await page.getByRole('link', { name: 'View linked DJ sets' }).click()
    await page.getByRole('link', { name: title, exact: true }).click()
    await page.getByRole('button', { name: 'Delete DJ set' }).click()
    await page.getByRole('button', { name: 'Delete permanently' }).click()
    await expect(page).toHaveURL(/\/music$/)
    expect((await editor.storage.from(mediaBucket).download(registered.object_path!)).error).toBeNull()
    expect(sql(`select count(*) from projects where id='${project}';`)).toBe('1')
    expect(sql(`select count(*) from project_media where project_id='${project}' and media_asset_id='${registered.id}';`)).toBe('1')
  } finally {
    sql(`delete from dj_sets where id='${set}'; delete from projects where id='${project}';
      delete from event_series where id='${series}'; delete from categories where id='${category}';`)
  }
})

test('Capabilities protect editing, apply bilingual publication and filter by website placement', async ({ page }) => {
  test.setTimeout(60_000)
  page.setDefaultTimeout(12_000)
  const ids = [randomUUID(), randomUUID()]
  const token = ids[0].slice(0, 8)
  const extra = Array.from({ length: 25 }, () => randomUUID())
  const names = [`Production ${token}`, `Wedding ${token}`, `Both ${token}`]
  const en = page.getByLabel('English title', { exact: true })
  const enDescription = page.getByLabel('English description', { exact: true })
  const save = page.getByRole('button', { name: 'Save changes', exact: true })
  const publish = page.getByRole('button', { name: 'Publish capability', exact: true })
  const heading = page.getByRole('heading', { name: 'Capabilities', exact: true })
  const publicRows = () => anonymous.from('capabilities').select('id,title_en,title_fr,description_en,description_fr,placement')
    .in('id', ids).order('display_order').order('id').throwOnError()
  const existing = Number(sql('select count(*) from capabilities;'))

  try {
    await page.goto('/capabilities')
    await expect(page).toHaveURL(/\/sign-in$/)
    await openLibrary(page, 'nonmember')
    await page.goto('/capabilities')
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await openLibrary(page, 'inactive')
    await page.goto('/capabilities/new')
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await openLibrary(page, 'editor')
    await page.getByRole('link', { name: 'Capabilities', exact: true }).click()
    await expect(heading).toBeVisible()
    await page.getByRole('link', { name: 'New capability' }).click()
    await expect(page.getByLabel('Website placement')).toHaveValue('production')
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page).toHaveURL(/\/capabilities\/[\da-f-]{36}$/)
    ids.push(page.url().split('/').at(-1)!)
    await expect(publish).toBeDisabled()
    expect((await publicRows()).data).toEqual([])
    await en.fill(names[2])
    await enDescription.fill('English production copy')
    await page.getByLabel('Website placement').selectOption('both')
    await page.getByRole('button', { name: 'French', exact: true }).click()
    await page.getByLabel('French title').fill(`Bilingue ${token}`)
    await page.getByLabel('French description').fill('Description française')
    await page.locator('main').getByRole('link', { name: 'Capabilities', exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText('Discard unsaved changes?')
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(publish).toBeDisabled()
    await save.click()
    await expect(publish).toBeEnabled()
    const transition = async (button: string, message: string) => {
      await page.getByRole('button', { name: button, exact: true }).click()
      await page.getByRole('button', { name: 'Confirm', exact: true }).click()
      await expect(page.getByText(message, { exact: true })).toBeVisible()
    }
    await transition('Publish capability', 'Capability published.')
    expect((await publicRows()).data).toEqual([{ id: ids[2], title_en: names[2], title_fr: `Bilingue ${token}`,
      description_en: 'English production copy', description_fr: 'Description française', placement: 'both' }])
    await transition('Return to draft', 'Capability returned to draft.')
    expect((await publicRows()).data).toEqual([])
    await transition('Publish capability', 'Capability published.')
    await transition('Archive capability', 'Capability archived.')
    expect((await publicRows()).data).toEqual([])
    await expect(page.getByRole('button', { name: 'Delete capability' })).toHaveCount(0)
    await transition('Republish capability', 'Capability published.')
    await page.getByRole('button', { name: 'English', exact: true }).click()
    await enDescription.fill('An unsaved local edit')
    sql(`update capabilities set description_en='Concurrent saved edit' where id='${ids[2]}';`)
    await save.click()
    await expect(page.getByRole('alert')).toContainText('changed in another session')
    await expect(enDescription).toHaveValue('An unsaved local edit')

    sql(`insert into capabilities(id,title_en,title_fr,description_en,description_fr,placement,display_order,status) values
      ('${ids[0]}','${names[0]}','Production','Copy','Texte','production',100,'published'),
      ('${ids[1]}','${names[1]}','Mariage','Copy','Texte','weddings',101,'draft');
      update capabilities set display_order=102 where id='${ids[2]}';`)
    await page.locator('main').getByRole('link', { name: 'Capabilities', exact: true }).click()
    await page.getByRole('button', { name: 'Discard and leave' }).click()
    await expect(heading).toBeVisible()
    const search = page.getByRole('searchbox', { name: 'Search capabilities' })
    const rows = page.getByRole('list', { name: 'Capabilities', exact: true }).getByRole('listitem')
    await search.fill(`Bilingue ${token}`)
    await expect(rows).toHaveCount(1)
    await page.setViewportSize({ width: 390, height: 900 })
    expect(await page.locator('body').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
    await page.setViewportSize({ width: 1280, height: 900 })
    await search.fill(token)
    await expect(rows).toHaveCount(3)
    await page.getByLabel('Website section').selectOption('production')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText(names[0])
    await page.getByLabel('Website section').selectOption('weddings')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText(names[1])
    await page.getByLabel('Status', { exact: true }).selectOption('published')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText(names[2])
    await page.getByLabel('Website section').selectOption('both')
    await page.getByLabel('Status', { exact: true }).selectOption('')
    await expect(rows).toHaveCount(1)
    await page.getByLabel('Website section').selectOption('')
    await expect(rows).toHaveCount(3)
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.locator('body').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(width)
      if (process.env.BOUPROD_CAPABILITY_SCREENSHOTS) {
        await page.locator('main').screenshot({ path: `${process.env.BOUPROD_CAPABILITY_SCREENSHOTS}/capabilities-${width}.png` })
      }
    }
    if (existing) {
      // Preserve owner-defined positions while exercising the UI against isolated rows.
      await page.route('**/rest/v1/capabilities?**', route => {
        const url = new URL(route.request().url())
        if (route.request().method() === 'GET') url.searchParams.set('id', `in.(${ids.join(',')})`)
        return route.continue({ url: url.toString() })
      })
      await page.route('**/rest/v1/rpc/save_capability_order', route => {
        const { desired_order: desired } = route.request().postDataJSON() as { desired_order: string[] }
        expect([...desired].sort()).toEqual([...ids].sort())
        sql(desired.map((id, i) => `update capabilities set display_order=${i} where id='${id}';`).join('\n'))
        return route.fulfill({ status: 204 })
      })
    }
    await page.getByRole('link', { name: 'Arrange capabilities' }).click()
    const ordered = page.getByRole('list', { name: 'Capability order' }).getByRole('listitem')
    await page.getByRole('button', { name: `Move ${names[2]} earlier` }).click()
    await expect(ordered.nth(1)).toContainText(names[2])
    await page.reload()
    await expect(ordered.nth(1)).toContainText(names[2])

    if (existing) await page.unroute('**/rest/v1/capabilities?**')
    sql(`insert into capabilities(id,title_en,display_order) values ${extra.map((id, index) =>
      `('${id}','Extra ${token} ${index}',${index + 10})`).join(',')};`)
    await page.locator('main').getByRole('link', { name: 'Capabilities', exact: true }).click()
    await search.fill('Extra ' + token)
    const pagination = page.getByRole('navigation', { name: 'Capability pages' })
    await expect(pagination).toContainText('Page 1 of 3')
    await expect(rows).toHaveCount(12)
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.locator('body').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(width)
      if (process.env.BOUPROD_CAPABILITY_SCREENSHOTS) {
        await page.locator('main').screenshot({ path: `${process.env.BOUPROD_CAPABILITY_SCREENSHOTS}/capabilities-many-${width}.png` })
      }
    }
    await pagination.getByRole('button', { name: 'Next' }).click()
    await expect(pagination).toContainText('Page 2 of 3')
    await expect(rows.first()).toContainText(`Extra ${token} 12`)
  } finally {
    sql(`delete from capabilities where id in ('${[...ids, ...extra].join("','")}');`)
  }
})

test('Capability covers and ordered portfolio links use the private Storage and anonymous REST contracts', async ({ page }) => {
  test.setTimeout(75_000)
  page.setDefaultTimeout(12_000)
  const ids = Array.from({ length: 8 }, () => randomUUID())
  const [capability, category, first, second, hidden, series, replacement, wedding] = ids
  const token = 'Portfolio ' + capability.slice(0, 8)
  const names = [`${token} First`, `${token} Second`, `${token} Hidden`]
  const filename = `${capability}-cover.png`
  const replacementName = `${capability}-replacement.png`
  const replacementPath = `assets/${replacement}.png`
  const bucket = anonymous.storage.from(mediaBucket)
  paths.add(replacementPath)
  const production = 'Production ' + token
  sql(`begin;
    insert into categories(id,slug,name_en,name_fr) values ('${category}','${fixture}-capability','Fixture','Essai');
    insert into event_series(id,slug) values ('${series}','${fixture}-capability');
    insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,status) values
      ('${first}','${fixture}-capability-first','${names[0]}','Premier','Copy','Texte','${category}',null,'published'),
      ('${second}','${fixture}-capability-second','${names[1]}','Deuxième','Copy','Texte','${category}',null,'published'),
      ('${hidden}','${fixture}-capability-hidden','${names[2]}','Privé','Copy','Texte','${category}','${series}','published');
    insert into capabilities(id,title_en,title_fr,description_en,description_fr,placement,display_order,status) values
      ('${capability}','${production}','Production bilingue','Fixture copy','Texte','both',1,'draft'),
      ('${wedding}','Wedding ${token}','Mariages','Fixture copy','Texte','weddings',2,'published');
    commit;`)
  try {
    await openLibrary(page, 'editor')
    await page.goto('/capabilities/' + capability)
    await page.getByText('Cover image', { exact: true }).click()
    const pixels = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 900
      canvas.height = 600
      const context = canvas.getContext('2d')!
      context.fillStyle = '#375962'
      context.fillRect(0, 0, 900, 600)
      return canvas.toDataURL().split(',')[1]
    }), 'base64')
    await page.getByLabel('Choose cover image').setInputFiles({ name: filename, mimeType: 'image/png', buffer: pixels })
    await expect(page.getByText('1 complete, 0 failed.')).toBeVisible()
    const { id, object_path: full, thumbnail_object_path: thumbnail } = (await editor.from('media_assets')
      .select('id,object_path,thumbnail_object_path').eq('original_filename', filename).single().throwOnError()).data!
    expect(full && thumbnail).toBeTruthy()
    const save = async () => {
      await page.getByRole('button', { name: 'Save changes', exact: true }).click()
      await expect(page.getByText('Changes saved.', { exact: true })).toBeVisible()
    }
    await save()
    expect((await bucket.createSignedUrl(full!, 120)).error).toBeTruthy()
    expect((await bucket.createSignedUrl(thumbnail!, 120)).error).toBeTruthy()

    expect((await editor.storage.from(mediaBucket).upload(replacementPath, pixels, { contentType: 'image/png' })).error).toBeNull()
    sql(`insert into media_assets(id,media_type,storage_bucket,object_path,original_filename)
      values ('${replacement}','image','${mediaBucket}','${replacementPath}','${replacementName}');
      insert into project_media(project_id,media_asset_id,placement) values ('${hidden}','${replacement}','cover');`)
    const selectCover = async (name: string) => {
      await page.getByRole('button', { name: 'Select cover from Media Library' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('searchbox', { name: 'Search filenames' }).fill(name)
      await dialog.getByRole('button', { name, exact: true }).click()
      await dialog.getByRole('button', { name: 'Set cover', exact: true }).click()
    }
    await selectCover(replacementName)
    await save()
    expect(sql(`select cover_asset_id from capabilities where id='${capability}';`)).toBe(replacement)
    await page.getByRole('button', { name: 'Clear cover' }).click()
    await save()
    expect(sql(`select cover_asset_id is null from capabilities where id='${capability}';`)).toBe('t')
    await selectCover(filename)
    await save()

    async function openProjects() {
      await page.getByRole('button', { name: 'Select projects' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('searchbox', { name: 'Search projects' }).fill(token)
      return dialog
    }
    let dialog = await openProjects()
    for (const name of names) await dialog.getByRole('checkbox', { name, exact: true }).check()
    await dialog.getByRole('button', { name: 'Attach selected (3)' }).click()
    const related = page.getByRole('list', { name: 'Related projects', exact: true })
    await expect(related.getByRole('listitem')).toHaveCount(3)
    await expect(related.getByRole('listitem').last()).toContainText('Hidden by series')
    await expect(related.getByRole('listitem').last().locator('img')).toBeVisible()
    dialog = await openProjects()
    await expect(dialog.getByRole('checkbox', { name: names[0] + ' Already attached' })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Select projects' })).toBeFocused()
    sql(`update capability_projects set display_order=9 where capability_id='${capability}' and project_id='${first}';`)
    await page.getByRole('button', { name: `Move ${names[1]} earlier` }).click()
    await expect(page.getByRole('alert')).toContainText('Related projects changed in another session')
    await expect(related.getByRole('listitem').first()).toContainText(names[1])
    await page.getByRole('button', { name: `Move ${names[0]} earlier` }).click()
    await expect(related.getByRole('listitem').nth(1)).toContainText(names[0])
    await expect(page.getByText('Related projects saved.')).toBeVisible()

    const transition = async (button: string, message: string) => {
      await page.getByRole('button', { name: button, exact: true }).click()
      await page.getByRole('button', { name: 'Confirm', exact: true }).click()
      await expect(page.getByText(message, { exact: true })).toBeVisible()
    }
    const selection = 'id,title_en,title_fr,description_en,description_fr,cover:media_assets!capabilities_cover_asset_id_fkey(storage_bucket,object_path,thumbnail_object_path,alt_text_en,alt_text_fr)'
    const feed = () => anonymous.from('capabilities').select(selection).in('id', [capability, wedding]).order('display_order').order('id')
    const individual = () => anonymous.from('capabilities')
      .select(selection + ',capability_projects(display_order,project:projects(id,slug,title_en,title_fr,event_date))')
      .eq('id', capability).order('display_order', { referencedTable: 'capability_projects' })
      .order('project_id', { referencedTable: 'capability_projects' }).throwOnError()
    expect((await individual()).data).toEqual([])
    await transition('Publish capability', 'Capability published.')
    expect((await feed().in('placement', ['production','both']).throwOnError()).data?.map(row => row.id)).toEqual([capability])
    const weddings = (await feed().in('placement', ['weddings','both']).throwOnError()).data!
    expect(weddings.map(row => row.id)).toEqual([capability, wedding])
    expect(weddings[1].cover).toBeNull()
    expect((await feed().eq('placement', 'both').throwOnError()).data?.map(row => row.id)).toEqual([capability])
    const publicCapability = (await individual()).data![0]
    expect(publicCapability).toMatchObject({
      title_en: production, title_fr: 'Production bilingue', description_fr: 'Texte',
      cover: { storage_bucket: mediaBucket, object_path: full, thumbnail_object_path: thumbnail },
      capability_projects: [
        { display_order: 0, project: { id: second, title_en: names[1], title_fr: 'Deuxième' } },
        { display_order: 1, project: { id: first, title_en: names[0], title_fr: 'Premier' } },
      ],
    })
    expect((await anonymous.from('capability_projects').select('project_id').eq('capability_id', capability).throwOnError())
      .data?.map(row => row.project_id).sort()).toEqual([first, second].sort())
    const previouslySigned = await bucket.createSignedUrl(full!, 120)
    expect(previouslySigned.error).toBeNull()
    expect((await bucket.createSignedUrl(thumbnail!, 120)).error).toBeNull()
    expect((await bucket.createSignedUrl(replacementPath, 120)).error).toBeTruthy()

    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.locator('body').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(width)
      if (process.env.BOUPROD_CAPABILITY_SCREENSHOTS) {
        await page.locator('main').screenshot({ path: `${process.env.BOUPROD_CAPABILITY_SCREENSHOTS}/capability-editor-${width}.png` })
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 })
    await transition('Archive capability', 'Capability archived.')
    await expect(related.getByRole('listitem')).toHaveCount(3)
    expect((await individual()).data).toEqual([])
    expect((await bucket.createSignedUrl(full!, 120)).error).toBeTruthy()
    expect((await bucket.createSignedUrl(thumbnail!, 120)).error).toBeTruthy()
    expect((await fetch(previouslySigned.data!.signedUrl)).ok).toBe(true)
    sql(`insert into project_media(project_id,media_asset_id,placement) values ('${second}','${id}','gallery');`)
    expect((await bucket.createSignedUrl(full!, 120)).error).toBeNull()
    expect((await bucket.createSignedUrl(thumbnail!, 120)).error).toBeNull()
    await page.getByRole('button', { name: `Remove ${names[2]} from capability` }).click()
    await expect(related.getByRole('listitem')).toHaveCount(2)
    expect(sql(`select count(*) from projects where id='${hidden}';`)).toBe('1')
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    await openLibrary(page, 'admin')
    await page.goto('/capabilities/' + capability)
    await page.getByRole('button', { name: 'Delete capability' }).click()
    await page.getByRole('button', { name: 'Delete permanently' }).click()
    await expect(page).toHaveURL(/\/capabilities$/)
    expect(sql(`select count(*) from capability_projects where capability_id='${capability}';`)).toBe('0')
    expect(sql(`select count(*) from projects where id in ('${first}','${second}','${hidden}');`)).toBe('3')
    expect(sql(`select count(*) from media_assets where id in ('${id}','${replacement}');`)).toBe('2')
    expect((await editor.storage.from(mediaBucket).download(replacementPath)).error).toBeNull()
    expect((await editor.storage.from(mediaBucket).download(full!)).error).toBeNull()
    expect((await editor.storage.from(mediaBucket).download(thumbnail!)).error).toBeNull()
  } finally {
    sql(`delete from capabilities where id in ('${capability}','${wedding}');
      delete from projects where id in ('${first}','${second}','${hidden}');
      delete from event_series where id='${series}'; delete from categories where id='${category}';`)
  }
})

test('Editorial lifecycle and anonymous handoff use the same published project and relationships', async ({ page }) => {
  test.setTimeout(80_000)
  const [category, series, project, organization, cap, music, ...quotes] = Array.from({ length: 9 }, () => randomUUID())
  const prefix = fixture + '-lifecycle'
  const short = project.slice(0, 8)
  const title = 'Lifecycle ' + short
  const bilingual = { title_en: title, title_fr: 'Cycle de vie ' + short, description_en: 'English copy', description_fr: 'Texte français' }
  const handoff = readFileSync(new URL('../../docs/FRONTEND_HANDOFF.md', import.meta.url), 'utf8')
  const examples = handoff.split('\n').filter(line => line.startsWith('GET /rest/v1/'))
  const bucket = anonymous.storage.from(mediaBucket)
  try {
    await editor.from('categories').insert({ id: category, slug: prefix, name_en: 'Fixture category', name_fr: 'Catégorie test' }).throwOnError()
    await editor.from('event_series').insert({ id: series, slug: prefix, ...bilingual }).throwOnError()
    await editor.from('projects').insert({ id: project, slug: prefix, category_id: category, event_series_id: series,
      event_date: '2028-06-16', ...bilingual }).throwOnError()
    await openLibrary(page, 'editor')
    const photo = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 780
      canvas.height = 480
      const context = canvas.getContext('2d')!
      context.fillStyle = '#5b5268'
      context.fillRect(0, 0, 780, 480)
      return canvas.toDataURL().split(',')[1]
    }), 'base64')
    const filenames = [prefix + '-cover.png', prefix + '-gallery.png']
    await page.getByLabel('Choose media files').setInputFiles(filenames.map(name => ({ name, mimeType: 'image/png', buffer: photo })))
    await expect(page.getByText('2 complete, 0 failed.')).toBeVisible()
    const assets = (await editor.from('media_assets').select('id,object_path,thumbnail_object_path,original_filename')
      .in('original_filename', filenames).throwOnError()).data!
    const cover = assets.find(asset => asset.original_filename === filenames[0])!
    const gallery = assets.find(asset => asset.original_filename === filenames[1])!
    expect(cover.thumbnail_object_path).toBeTruthy()
    await editor.rpc('save_project_media', { target_project: project, expected_gallery: [], gallery: [cover.id, gallery.id], cover: cover.id }).throwOnError()
    await editor.rpc('save_project_media', { target_project: project, expected_cover: cover.id, cover: cover.id,
      expected_gallery: [cover.id, gallery.id], gallery: [gallery.id, cover.id] }).throwOnError()
    await editor.from('organizations').insert({ id: organization, name: title, status: 'published', is_featured: true }).throwOnError()
    await editor.from('project_organizations').insert({ organization_id: organization, project_id: project, relationship: 'sponsor' }).throwOnError()
    await editor.from('testimonials').insert(['production', 'weddings', 'general'].map((placement, index) => ({
      id: quotes[index], display_name: title, quote_en: 'English quote', quote_fr: 'Témoignage français',
      original_language: 'fr', placement, project_id: project, organization_id: organization,
      is_featured: true, permission_to_publish: true, status: 'published',
    }))).throwOnError()
    await editor.from('capabilities').insert({ id: cap, ...bilingual, placement: 'both', status: 'published' }).throwOnError()
    await editor.rpc('save_capability_projects', { target_capability: cap, expected_order: [], desired_order: [project] }).throwOnError()
    await editor.from('dj_sets').insert({ id: music, title, project_id: project, status: 'published', is_featured: true,
      youtube_video_id: randomBytes(9).toString('base64url').slice(0, 11), thumbnail_asset_id: cover.id }).throwOnError()

    await page.goto(`/projects/${project}/preview`)
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'French' }).click()
    await expect(page.getByRole('heading', { name: bilingual.title_fr, exact: true })).toBeVisible()
    expect((await anonymous.from('projects').select('id').eq('id', project).throwOnError()).data).toEqual([])
    await editor.from('projects').update({ status: 'published', is_featured: true }).eq('id', project).throwOnError()
    expect((await anonymous.from('projects').select('id').eq('id', project).throwOnError()).data).toEqual([])
    const seriesRow = (await editor.from('event_series').select('updated_at').eq('id', series).single().throwOnError()).data!
    await editor.rpc('set_event_series_publication', { target_series: series, expected_updated_at: seriesRow.updated_at,
      expected_published_editions: 1, next_status: 'published' }).throwOnError()

    expect(examples.length).toBe(23)
    for (const example of examples) {
      const path = example.slice(4).replaceAll('live-events', prefix).replaceAll('example-project', prefix)
        .replaceAll('snowy-apres', prefix).replaceAll('example-edition', prefix).replaceAll('<project-id>', project)
        .replaceAll('<capability-id>', cap)
      const url = new URL(api + path)
      const name = url.pathname.split('/').at(-1)
      if (name === 'projects') url.searchParams.set('id', 'eq.' + project)
      if (name === 'categories' || name === 'event_series') url.searchParams.set('slug', 'eq.' + prefix)
      if (name === 'organizations') url.searchParams.set('id', 'eq.' + organization)
      if (name === 'public_testimonials') url.searchParams.set('id', `in.(${quotes.join(',')})`)
      if (name === 'capabilities') url.searchParams.set('id', 'eq.' + cap)
      if (name === 'dj_sets') url.searchParams.set('id', 'eq.' + music)
      const response = await fetch(url, { headers: { apikey: status.PUBLISHABLE_KEY }, signal: AbortSignal.timeout(8000) })
      expect(response.status, 'Frontend query for ' + name).toBe(200)
      const rows = await response.json()
      if (url.searchParams.get('offset')) { expect(rows).toEqual([]); continue }
      expect(rows.length, 'Fixture returned by ' + name).toBeGreaterThan(0)
      if (url.searchParams.has('gallery.order')) {
        expect(rows[0].gallery.map((entry: { media_assets: { object_path: string } }) => entry.media_assets.object_path))
          .toEqual([gallery.object_path, cover.object_path])
      }
      if (url.searchParams.has('capability_projects.order')) {
        expect(rows[0].capability_projects[0].project).toMatchObject({ id: project, title_fr: bilingual.title_fr })
      }
      if (url.searchParams.has('project_organizations.relationship')) {
        expect(rows[0].project_organizations[0]).toMatchObject({ relationship: 'sponsor', organizations: { name: title } })
      }
    }

    const nav: [string, RegExp][] = [
      ['/', /^Overview$/], ['/projects', /^Projects$/], ['/categories', /^Categories$/], ['/event-series', /^Event series$/],
      ['/media', /^Media library$/], ['/projects/featured', /^Featured work$/], ['/organizations', /^Partners & Clients$/],
      ['/testimonials', /^Testimonials$/], ['/music', /^Music$/], ['/capabilities', /^Capabilities$/], ['/inquiries', /^Inquiries$/],
    ]
    for (const [path, heading] of nav) {
      await page.goto(path)
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
      const review = process.env.BOUPROD_REVIEW_SCREENSHOTS
      if (review && path === '/media') {
        await page.getByRole('searchbox', { name: 'Search filenames' }).fill(prefix)
        await expect(page.getByText(filenames[0], { exact: true })).toBeVisible()
      }
      for (const width of [1440, 1024, 390]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await page.locator('body').evaluate(body => body.scrollWidth), path).toBeLessThanOrEqual(width)
        if (review && path !== '/inquiries') {
          // Mask library previews so a development asset never enters these artifacts.
          const images = page.locator('main img').filter({ visible: true })
          const tag = path.slice(1).replaceAll('/', '-') || 'overview'
          await page.locator('main').screenshot({ path: `${review}/review-${tag}-${width}.png`, mask: [images], maskColor: '#33343a' })
        }
      }
    }

    const signed = await bucket.createSignedUrl(cover.object_path!, 120)
    expect(signed.error).toBeNull()
    const updatedSeries = (await editor.from('event_series').select('updated_at').eq('id', series).single().throwOnError()).data!
    await editor.rpc('set_event_series_publication', { target_series: series, expected_updated_at: updatedSeries.updated_at,
      expected_published_editions: 1, next_status: 'archived' }).throwOnError()
    for (const [table, identifier, value] of [
      ['projects', 'id', project], ['dj_sets', 'id', music], ['public_testimonials', 'id', quotes[0]], ['capability_projects', 'capability_id', cap],
    ]) {
      const result = await fetch(api + '/rest/v1/' + table + '?select=' + identifier + '&' + identifier + '=eq.' + value,
        { headers: { apikey: status.PUBLISHABLE_KEY }, signal: AbortSignal.timeout(8000) })
      expect(result.ok).toBe(true)
      expect(await result.json()).toEqual([])
    }
    expect((await anonymous.from('capabilities').select('id').eq('id', cap).throwOnError()).data).toEqual([{ id: cap }])
    expect((await bucket.createSignedUrl(cover.object_path!, 120)).error).toBeTruthy()
    expect((await bucket.createSignedUrl(cover.thumbnail_object_path!, 120)).error).toBeTruthy()
    expect((await fetch(signed.data!.signedUrl)).ok).toBe(true)
    expect((await editor.storage.from(mediaBucket).download(cover.object_path!)).error).toBeNull()
    expect((await editor.from('project_media').select('media_asset_id').eq('project_id', project).throwOnError()).data?.length).toBe(3)
  } finally {
    sql(`begin; delete from testimonials where id in ('${quotes.join("','")}');
      delete from dj_sets where id='${music}'; delete from capabilities where id='${cap}';
      delete from projects where id='${project}'; delete from organizations where id='${organization}';
      delete from event_series where id='${series}'; delete from categories where id='${category}'; commit;`)
  }
})
