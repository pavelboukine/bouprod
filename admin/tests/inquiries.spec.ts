import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import type { Database } from '../src/lib/database.types'

const root = fileURLToPath(new URL('../..', import.meta.url))
const api = 'http://127.0.0.1:55321'
const mailpit = 'http://127.0.0.1:55324'
const endpoint = api + '/functions/v1/submit-inquiry'
const notifications = api + '/functions/v1/inquiry-notifications'
const marker = 'inquiryfixture' + randomBytes(6).toString('hex')
const password = randomBytes(25).toString('base64url')
const keys = new Set<string>()
const users = {
  admin: { email: `admin-${marker}@example.test`, role: 'administrator', active: true, id: '', token: '' },
  editor: { email: `editor-${marker}@example.test`, role: 'editor', active: true, id: '', token: '' },
  inactive: { email: `inactive-${marker}@example.test`, role: 'administrator', active: false, id: '', token: '' },
  guest: { email: `guest-${marker}@example.test`, role: null, active: false, id: '', token: '' },
} as const satisfies Record<string, { email: string; role: string | null; active: boolean; id: string; token: string }>

const ids = Object.fromEntries(['category', 'series', 'publicProject', 'hiddenProject', 'production', 'wedding', 'both', 'private'].map(name => [name, randomUUID()]))
const newEmail = (prefix: string) => `${prefix}-${marker}@example.test`
const payload = (prefix: string, changes = {}) => ({
  first_name: 'Élodie', last_name: 'D’Arcy', email: newEmail(prefix), language: 'fr', inquiry_type: 'production',
  message: `Bonjour, réserve de son ☃. ${marker}`, ...changes,
})
let publishable: string

function sql(statement: string) {
  return execFileSync('docker', ['exec', '-i', '-u', 'postgres', 'supabase_db_bouprod', 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'], {
    input: statement, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  }).trim()
}

function client(key: string) {
  return createClient<Database>(api, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function send(body: unknown, options: { key?: string; headers?: Record<string, string>; raw?: string } = {}) {
  const key = options.key ?? randomUUID()
  if (/^[a-f\d-]{36}$/.test(key)) keys.add(key)
  const response = await fetch(endpoint, { method: 'POST', headers: {
    'content-type': 'application/json', 'idempotency-key': key, ...options.headers,
  }, body: options.raw ?? JSON.stringify(body), signal: AbortSignal.timeout(23_000) })
  return { status: response.status, body: await response.json(), retry: response.headers.get('retry-after') }
}

async function notify(body: unknown, token?: string) {
  const response = await fetch(notifications, { method: 'POST', headers: {
    'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}),
  }, body: JSON.stringify(body), signal: AbortSignal.timeout(23_000) })
  return { status: response.status, body: await response.json() }
}

async function captured() {
  const response = await fetch(mailpit + '/api/v1/search?query=' + encodeURIComponent(marker), { signal: AbortSignal.timeout(4000) })
  if (!response.ok) throw new Error('Mailpit search unavailable')
  const list = await response.json() as { messages: { ID: string }[] }
  return list.messages ?? []
}

async function logIn(page: Page, email: string) {
  await expect(page).toHaveURL(/\/sign-in$/)
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).evaluate((input, credential) => {
    ;(input as HTMLInputElement).value = credential
  }, password)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

function inquiryFor(prefix: string) {
  return sql(`select id from inquiries where email='${newEmail(prefix)}';`)
}

test.beforeAll(async () => {
  const db = execFileSync('docker', ['port', 'supabase_db_bouprod', '5432/tcp'], { encoding: 'utf8' }).trim()
  const status = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  if (db !== '127.0.0.1:55322' || status.API_URL !== api) throw new Error('Expected the local BOUPROD stack')
  const health = await fetch(endpoint, { method: 'OPTIONS', headers: { origin: 'http://127.0.0.1:5174' } })
  if (health.status !== 204) throw new Error('Serve the local inquiry functions using the repository instructions.')
  publishable = status.PUBLISHABLE_KEY
  const privileged = client(status.SERVICE_ROLE_KEY)
  for (const account of Object.values(users)) {
    const result = await privileged.auth.admin.createUser({ email: account.email, password, email_confirm: true })
    const id = result.data.user?.id
    if (result.error || !id || !/^[a-f\d-]{36}$/.test(id)) throw new Error('Could not provision synthetic accounts')
    Object.assign(account, { id })
    if (account.role) sql(`insert into team_members(user_id,role,is_active) values ('${id}','${account.role}',${account.active});`)
    const signIn = await client(publishable).auth.signInWithPassword({ email: account.email, password })
    if (signIn.error || !signIn.data.session) throw new Error('Synthetic session unavailable')
    Object.assign(account, { token: signIn.data.session.access_token })
  }
})

test.afterAll(async () => {
  const quoted = (values: string[]) => values.map(value => "'" + value + "'").join(',')
  sql(`begin;
    delete from inquiries where email like '%-${marker}@example.test';
    ${keys.size ? `delete from private.inquiry_receipts where key in (${quoted([...keys])});` : ''}
    delete from projects where id in ('${ids.publicProject}','${ids.hiddenProject}');
    delete from categories where id='${ids.category}';
    delete from event_series where id='${ids.series}';
    delete from capabilities where id in ('${ids.production}','${ids.wedding}','${ids.both}','${ids.private}');
    delete from auth.users where email in (${quoted(Object.values(users).map(account => account.email))});
    commit;`)
  const messages = await captured()
  if (messages.length) {
    const selected: string[] = []
    for (const message of messages) {
      const response = await fetch(mailpit + '/api/v1/message/' + encodeURIComponent(message.ID), { signal: AbortSignal.timeout(4000) })
      if (!response.ok) throw new Error('Could not verify a synthetic Mailpit message before cleanup')
      const detail = await response.json()
      if (detail.Text?.includes(marker)) selected.push(message.ID)
    }
    if (selected.length) {
      const response = await fetch(mailpit + '/api/v1/messages', { method: 'DELETE',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ IDs: selected }), signal: AbortSignal.timeout(4000) })
      if (!response.ok) throw new Error('Could not remove synthetic Mailpit messages')
    }
  }
})

test('Inquiry endpoint accepts three bilingual inquiry types and snapshots only public context', async () => {
  test.setTimeout(45_000)
  sql(`begin;
    insert into categories(id,slug,name_en,name_fr) values ('${ids.category}','${marker}','Fixture','Essai');
    insert into event_series(id,slug) values ('${ids.series}','${marker}');
    insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,status) values
      ('${ids.publicProject}','${marker}-public','Light project','Projet lumière','Copy','Texte','${ids.category}',null,'published'),
      ('${ids.hiddenProject}','${marker}-hidden','Hidden title','Titre privé','Copy','Texte','${ids.category}','${ids.series}','published');
    insert into capabilities(id,title_en,title_fr,description_en,description_fr,placement,status) values
      ('${ids.production}','Production service','Sonorisation','Copy','Texte','production','published'),
      ('${ids.wedding}','Wedding service','Mariage','Copy','Texte','weddings','published'),
      ('${ids.both}','Both sections','Éclairage','Copy','Texte','both','published'),
      ('${ids.private}','Private service','Privé','Copy','Texte','both','archived');
    commit;`)
  const production = await send(payload('production', {
    source: 'project', project_id: ids.publicProject, capability_id: ids.both,
    selected_capability_ids: [ids.production, ids.both, ids.private, ids.wedding, randomUUID()],
    event_date: '2028-02-29', organization: 'Événements d’Anjou', attendance: 120, venue: 'Gatineau',
    phone: '+1 (819) 555-0123 poste 42',
  }))
  expect(production).toMatchObject({ status: 200, body: { ok: true } })
  const wedding = await send(payload('wedding', {
    inquiry_type: 'wedding', language: 'en', source: 'weddings', project_id: ids.hiddenProject,
    capability_id: ids.private, selected_capability_ids: [ids.both, ids.wedding, ids.production], partner_name: 'René',
  }))
  expect(wedding.status).toBe(200)
  const general = await send(payload('general', { inquiry_type: 'general', language: 'en', source: 'contact',
    project_id: randomUUID(), capability_id: randomUUID(), selected_capability_ids: [ids.wedding, ids.production] }))
  expect(general).toMatchObject({ status: 200, body: { ok: true } })

  const productionId = inquiryFor('production')
  const row = (prefix: string) => JSON.parse(sql(`select to_jsonb(i) from inquiries i where email='${newEmail(prefix)}';`))
  expect(row('production')).toMatchObject({ first_name: 'Élodie', last_name: 'D’Arcy', language: 'fr', event_date: '2028-02-29',
    inquiry_type: 'production', organization: 'Événements d’Anjou', attendance: 120, status: 'new',
    project_context: { id: ids.publicProject, title_fr: 'Projet lumière' }, capability_context: { id: ids.both, title_fr: 'Éclairage' },
    selected_capabilities: [{ id: ids.production }, { id: ids.both }] })
  expect(row('wedding')).toMatchObject({ inquiry_type: 'wedding', language: 'en', partner_name: 'René',
    project_context: null, capability_context: null, selected_capabilities: [{ id: ids.both }, { id: ids.wedding }] })
  expect(row('general')).toMatchObject({ inquiry_type: 'general', project_context: null, capability_context: null,
    selected_capabilities: [{ id: ids.wedding }, { id: ids.production }] })
  expect(sql(`select status,attempts from inquiry_notifications where inquiry_id='${productionId}';`)).toBe('sent|1')

  const messages = await captured()
  expect(messages.length).toBeGreaterThanOrEqual(3)
  const details = await Promise.all(messages.map(async item =>
    await (await fetch(mailpit + '/api/v1/message/' + encodeURIComponent(item.ID))).json()))
  const email = details.find(message => message.Text?.includes('/inquiries/' + productionId))
  expect(email?.Text).toContain('Selected services: Sonorisation, Éclairage')
  expect(email.Text.replaceAll('\r\n', '\n')).toContain('Event date: 2028-02-29\nLocation: Gatineau')
  expect(email.HTML || '').toBe('')
  sql(`update capabilities set title_fr='New copy' where id='${ids.both}';
    delete from projects where id='${ids.publicProject}'; delete from capabilities where id='${ids.both}';`)
  expect(row('production')).toMatchObject({ project_context: { id: ids.publicProject, title_fr: 'Projet lumière' },
    capability_context: { id: ids.both, title_fr: 'Éclairage' } })
})

test('Inquiry endpoint rejects invalid traffic and discards honeypot entries', async () => {
  test.setTimeout(45_000)
  expect((await fetch(endpoint)).status).toBe(405)
  expect((await fetch(endpoint, { method: 'OPTIONS', headers: { origin: 'https://unlisted.example.test' } })).status).toBe(403)
  expect((await send(payload('invalid'), { headers: { 'content-type': 'text/plain' } })).status).toBe(415)
  expect((await send(undefined, { raw: '{"invalid":' })).body).toEqual({ ok: false, code: 'invalid_json' })
  expect((await send(undefined, { raw: 'x'.repeat(32 * 1024 + 1) })).status).toBe(413)
  expect((await send({}, { key: 'invalid' })).body).toEqual({ ok: false, code: 'invalid_fields', fields: { idempotency_key: 'invalid' } })
  expect((await send({})).body.fields).toMatchObject({ first_name: 'required', last_name: 'required', email: 'required',
    message: 'required', inquiry_type: 'required', language: 'required' })
  for (const fields of [
    { email: 'client@example.test\r\nBcc: anyone@example.test' }, { email: 'novalidemail' },
    { message: 'x'.repeat(5001) }, { attendance: 2.5 }, { attendance: 1000001 },
    { event_date: '2027-02-29' }, { event_date: '2027-05-12T00:00:00Z' }, { phone: 'unlisted' },
    { first_name: [] }, { language: 'es' }, { source: 'https://site.test/?tracking=1' }, { capability_id: 'not-a-uuid' },
    { selected_capability_ids: Array.from({ length: 13 }, () => randomUUID()) },
    { selected_capability_ids: [ids.wedding, ids.wedding] }, { unknown_attribute: 'ignored?' },
  ]) {
    const invalid = await send(payload('invalid', fields))
    expect(invalid.status).toBe(400)
    expect(invalid.body.code).toBe('invalid_fields')
  }
  expect((await send(payload('honeypot', { website: 'filled by automation' }))).body).toEqual({ ok: true })
  expect(inquiryFor('honeypot')).toBe('')
  expect(inquiryFor('invalid')).toBe('')
})

test('Durable rate limiting ignores spoofed IP headers and idempotency survives concurrent retries', async () => {
  test.setTimeout(75_000)
  const key = randomUUID()
  const duplicate = payload('concurrent', { inquiry_type: 'general', message: `Same key concurrency ${marker}` })
  const before = (await captured()).length
  const responses = await Promise.all(Array.from({ length: 5 }, () => send(duplicate, { key })))
  expect(responses.map(response => response.status)).toEqual([200, 200, 200, 200, 200])
  expect(sql(`select count(*) from inquiries where email='${duplicate.email}';`)).toBe('1')
  expect(sql(`select attempts from inquiry_notifications where inquiry_id='${inquiryFor('concurrent')}';`)).toBe('1')
  expect((await captured()).length).toBe(before + 1)
  expect((await send({ ...duplicate, message: 'Changed input' }, { key })).body).toEqual({ ok: false, code: 'idempotency_conflict' })
  for (let index = 0; index < 5; index++) {
    const result = await send(payload('limited', { message: `Distinct submission ${index} ${marker}` }), { headers: { 'x-forwarded-for': `198.51.100.${index}`, 'x-real-ip': `203.0.113.${index}` } })
    expect(result.status).toBe(200)
  }
  const limited = await send(payload('limited', { email: newEmail('limited').toUpperCase() }), {
    headers: { 'x-forwarded-for': '203.0.113.20', 'cf-connecting-ip': '203.0.113.40' },
  })
  expect(limited).toEqual({ status: 429, body: { ok: false, code: 'rate_limited' }, retry: '3600' })
  expect((await send(payload('shared-network'), { headers: { 'x-forwarded-for': '203.0.113.20' } })).status).toBe(200)
})

test('Notification endpoint protects retry and recovers a due pending outbox record', async () => {
  let failed = randomUUID()
  const pending = randomUUID()
  const outage = process.env.BOUPROD_VERIFY_MAIL_OUTAGE === '1'
  if (outage) {
    const container = 'supabase_inbucket_bouprod'
    const state = execFileSync('docker', ['inspect', '--format', '{{.State.Status}}', container], { encoding: 'utf8' }).trim()
    expect(state).toBe('running')
    execFileSync('docker', ['pause', container], { stdio: 'ignore' })
    try {
      const result = await send(payload('failed', { message: `Failed delivery fixture ${marker}` }))
      expect(result).toMatchObject({ status: 200, body: { ok: true } })
      failed = inquiryFor('failed')
      expect(failed).toMatch(/^[a-f\d-]{36}$/)
      expect(sql(`select status,attempts,last_error from inquiry_notifications where inquiry_id='${failed}';`))
        .toBe('failed|1|provider_unavailable')
    } finally {
      execFileSync('docker', ['unpause', container], { stdio: 'ignore' })
    }
    sql(`update inquiry_notifications set last_attempt_at=now()-interval '1 minute' where inquiry_id='${failed}';`)
  }
  const workerToken = readFileSync(new URL('../../supabase/functions/.env', import.meta.url), 'utf8')
    .match(/^INQUIRY_WORKER_TOKEN=(\S+)$/m)?.[1]
  sql(`begin;
    ${outage ? `update inquiries set internal_note='Internal-only note marker' where id='${failed}';` : `
      insert into inquiries(id,first_name,last_name,email,inquiry_type,message,language,internal_note) values
        ('${failed}','Retry','Fixture','${newEmail('failed')}','general','Failed test ${marker}','en','Internal-only note marker');
      insert into inquiry_notifications(inquiry_id,status,attempts,last_attempt_at,last_error) values
        ('${failed}','failed',1,now()-interval '1 minute','provider_unavailable');`}
    insert into inquiries(id,first_name,last_name,email,inquiry_type,message,language) values
      ('${pending}','Pending','Fixture','${newEmail('pending')}','general','Pending test ${marker}','en');
    insert into inquiry_notifications(inquiry_id) values ('${pending}');
    commit;`)
  for (const token of [undefined, users.guest.token, users.inactive.token, 'not-a-valid-token']) {
    expect((await notify({ id: failed }, token)).status).toBe(403)
  }
  expect((await notify({}, users.editor.token)).status).toBe(403)
  expect(await notify({ id: failed }, users.editor.token)).toEqual({ status: 200, body: { ok: true, status: 'sent' } })
  expect((await notify({ id: failed }, users.admin.token)).status).toBe(409)
  expect(sql(`select status,attempts from inquiry_notifications where inquiry_id='${failed}';`)).toBe('sent|2')

  // A scheduler test must never process anyone else's due local notifications.
  const otherDue = sql(`select exists(select 1 from inquiry_notifications n join inquiries i on i.id=n.inquiry_id
    where n.inquiry_id <> '${pending}' and n.status <> 'sent' and n.attempts < 5 and n.next_attempt_at <= now()
      and (n.lease_expires_at is null or n.lease_expires_at <= now()) and i.status <> 'spam');`)
  if (otherDue === 'f') {
    if (!workerToken) throw new Error('Configure the local inquiry worker token before running integration tests.')
    expect(await notify({}, workerToken)).toEqual({ status: 200, body: { ok: true, processed: 1 } })
    expect(sql(`select status,attempts from inquiry_notifications where inquiry_id='${pending}';`)).toBe('sent|1')
  }
  const messages = await captured()
  for (const { ID } of messages) {
    const detail = await (await fetch(mailpit + '/api/v1/message/' + encodeURIComponent(ID))).json()
    expect(detail.Text).not.toContain('Internal-only note marker')
  }
  const anonymous = client(publishable)
  expect((await anonymous.from('inquiries').select('email')).error).toBeTruthy()
  expect((await anonymous.from('inquiry_notifications').select('status')).error).toBeTruthy()
})

test('Admin inquiry inbox filters, edits and renders messages as text at representative widths', async ({ page }) => {
  test.setTimeout(75_000)
  const rows = Array.from({ length: 15 }, () => randomUUID())
  const term = marker + 'ui'
  const fullName = 'Chloé ' + term + ' Essai'
  const unsafe = '<img src=x onerror=alert(1)>'
  const baseNewCount = Number(sql("select count(*) from inquiries where status='new';"))
  sql(`begin;
    insert into inquiries(id,first_name,last_name,email,inquiry_type,message,language,event_date,source,created_at) values
      ${rows.map((id, index) => `('${id}','Chloé ${term}','Essai','ui${index}-${marker}@example.test',
        '${index === 0 ? 'wedding' : 'general'}','${index === 0 ? unsafe : 'Message'} ${marker}','fr','2028-02-29','contact',
        now() - interval '${index} minutes')`).join(',')};
    insert into inquiry_notifications(inquiry_id,status,attempts,last_attempt_at,last_error)
      values ('${rows[0]}','failed',1,now()-interval '2 minutes','provider_unavailable');
    commit;`)
  await page.goto('/inquiries')
  await logIn(page, users.editor.email)
  await page.getByRole('link', { name: 'Inquiries', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Inquiries', exact: true })).toBeVisible()
  await expect(page.getByText(`${baseNewCount + 15} new inquiries`, { exact: true })).toBeVisible()
  const search = page.getByRole('searchbox', { name: 'Search inquiries' })
  await search.fill(fullName)
  const list = page.getByRole('list', { name: 'Inquiries', exact: true })
  await expect(list.getByRole('listitem')).toHaveCount(12)
  const navigation = page.getByRole('navigation', { name: 'Inquiry pages' })
  await navigation.getByRole('button', { name: 'Next' }).click()
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await page.getByLabel('Type', { exact: true }).selectOption('wedding')
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await page.getByLabel('Status', { exact: true }).selectOption('in_progress')
  await expect(page.getByText('No matching inquiries.')).toBeVisible()
  await page.getByLabel('Status', { exact: true }).selectOption('new')
  await expect(list.getByRole('listitem')).toHaveCount(1)

  async function view(tag: string) {
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.locator('body').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width)
      if (process.env.BOUPROD_INQUIRY_SCREENSHOTS) {
        await page.locator('main').screenshot({ path: `${process.env.BOUPROD_INQUIRY_SCREENSHOTS}/${tag}-${width}.png` })
      }
    }
  }
  await view('inbox')
  await list.getByRole('link', { name: fullName }).click()
  await expect(page.getByRole('heading', { name: fullName, exact: true })).toBeVisible()
  await expect(page.getByText(unsafe, { exact: false })).toBeVisible()
  await expect(page.locator('.inquiry-message img')).toHaveCount(0)
  await expect(page.getByText('2028-02-29', { exact: true })).toBeVisible()
  expect(sql(`select status from inquiries where id='${rows[0]}';`)).toBe('new')
  await expect(page.getByRole('link', { name: 'Reply by email' })).toHaveAttribute('href', 'mailto:' + newEmail('ui0'))
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.getByRole('button', { name: 'Copy email' }).click()
  await expect(page.getByText('Email address copied.', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(newEmail('ui0'))
  await view('inquiry-detail')
  await page.getByRole('button', { name: 'Retry notification' }).click()
  await expect(page.getByText('Notification sent.', { exact: true })).toBeVisible()
  await expect(page.getByText('Sent', { exact: true }).first()).toBeVisible()

  const note = page.getByLabel('Internal note', { exact: true })
  const save = page.getByRole('button', { name: 'Save changes', exact: true })
  await page.getByLabel('Status', { exact: true }).selectOption('in_progress')
  await note.fill('Fixture follow-up note')
  await page.locator('main').getByRole('link', { name: 'Inquiries', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Discard unsaved changes?')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await save.click()
  await expect(page.getByText('Inquiry updated.', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Delete inquiry' })).toHaveCount(0)
  await note.fill('Unsaved fixture edit')
  sql(`update inquiries set internal_note='Concurrent fixture update' where id='${rows[0]}';`)
  await save.click()
  await expect(page.getByRole('alert')).toContainText('changed in another session')
  await expect(note).toHaveValue('Unsaved fixture edit')
})

test('Only an administrator can confirm permanent inquiry deletion', async ({ page }) => {
  const id = randomUUID()
  sql(`begin; insert into inquiries(id,first_name,last_name,email,inquiry_type,message,language,status)
    values ('${id}','Delete','Fixture','${newEmail('delete')}','general','Synthetic ${marker}','en','closed');
    insert into inquiry_notifications(inquiry_id) values ('${id}'); commit;`)
  await page.goto('/inquiries/' + id)
  await logIn(page, users.admin.email)
  await page.getByRole('link', { name: 'Inquiries', exact: true }).waitFor()
  await page.goto('/inquiries/' + id)
  await expect(page.getByRole('heading', { name: 'Delete Fixture' })).toBeVisible()
  await page.getByRole('button', { name: 'Delete inquiry', exact: true }).click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  expect(sql(`select count(*) from inquiries where id='${id}';`)).toBe('1')
  await page.getByRole('button', { name: 'Delete inquiry', exact: true }).click()
  await page.getByRole('button', { name: 'Delete permanently', exact: true }).click()
  await expect(page).toHaveURL(/\/inquiries$/)
  expect(sql(`select count(*) from inquiries where id='${id}';`)).toBe('0')
  expect(sql(`select count(*) from inquiry_notifications where inquiry_id='${id}';`)).toBe('0')
  expect((await notify({ id }, users.admin.token)).status).toBe(409)
})

test('Inquiry inbox and detail routes require an active staff membership', async ({ page }) => {
  await page.goto('/inquiries/' + randomUUID())
  await logIn(page, users.guest.email)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await page.goto('/inquiries')
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await logIn(page, users.inactive.email)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
})
