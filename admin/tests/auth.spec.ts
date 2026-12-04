import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const root = fileURLToPath(new URL('../..', import.meta.url))
const api = 'http://127.0.0.1:55321'
const database = 'supabase_db_bouprod'
const suffix = randomUUID()
const password = randomBytes(25).toString('base64url')
const users = {
  administrator: { email: `admin-${suffix}@example.test`, id: '' },
  editor: { email: `editor-${suffix}@example.test`, id: '' },
  nonmember: { email: `nonmember-${suffix}@example.test`, id: '' },
  inactive: { email: `inactive-${suffix}@example.test`, id: '' },
}
const titles = {
  project: `Browser test ${suffix}`,
  slug: `browser-test-${suffix}`,
}

function sql(statement: string) {
  return execFileSync('docker', ['exec', '-i', '-u', 'postgres', database, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'], {
    input: statement, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  }).trim()
}

async function login(page: Page, email: string, credential = password) {
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).evaluate((input, value) => {
    ;(input as HTMLInputElement).value = value
  }, credential)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

function counts() {
  return sql(`select count(*), count(*) filter (where status='published'),
    (select count(*) from public.event_series), (select count(*) from public.media_assets) from public.projects;`).split('|')
}

test.beforeAll(async () => {
  const port = execFileSync('docker', ['port', database, '5432/tcp'], { encoding: 'utf8' }).trim()
  if (port !== '127.0.0.1:55322') throw new Error('Expected the local BOUPROD database binding.')
  const bindings = execFileSync('docker', ['port', 'supabase_kong_bouprod', '8000/tcp'], { encoding: 'utf8' }).trim()
  if (bindings !== '127.0.0.1:55321') throw new Error('Expected the local BOUPROD API binding.')
  const status = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  if (typeof status.SERVICE_ROLE_KEY !== 'string' || status.API_URL.replace('localhost', '127.0.0.1') !== api) {
    throw new Error('Local fixture provisioning is unavailable.')
  }
  // This client runs only in Node against the verified loopback gateway.
  const privileged = createClient(api, status.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  for (const account of Object.values(users)) {
    const { data, error } = await privileged.auth.admin.createUser({ email: account.email, password, email_confirm: true })
    if (error || !data.user || !/^[0-9a-f-]{36}$/.test(data.user.id)) throw new Error('Could not provision a synthetic user.')
    account.id = data.user.id
  }
  sql(`insert into public.team_members (user_id, role, is_active) values
    ('${users.administrator.id}', 'administrator', true),
    ('${users.editor.id}', 'editor', true),
    ('${users.inactive.id}', 'administrator', false);`)
})

test.afterAll(() => {
  const emails = Object.values(users).map(account => `'${account.email}'`).join(',')
  if (!Object.values(users).some(account => account.id)) return
  sql(`delete from auth.users where email in (${emails});`)
  if (sql(`select count(*) from auth.users where email in (${emails});`) !== '0') throw new Error('Synthetic user cleanup failed.')
})

test('signed-out visitors are redirected from protected routes', async ({ page }) => {
  await page.goto('/team')
  await expect(page).toHaveURL(/\/sign-in$/)
  await expect(page.getByRole('heading', { name: 'Administration' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Team' })).toHaveCount(0)
})

test('invalid credentials and password visibility are handled', async ({ page }) => {
  await page.goto('/sign-in')
  await page.getByRole('button', { name: 'Show password' }).click()
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text')
  await page.getByRole('button', { name: 'Hide password' }).click()
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'password')
  await login(page, users.administrator.email, 'invalid-test-only-password')
  await expect(page.getByRole('alert')).toHaveText('The email or password is incorrect.')
})

test('administrator signs in, restores a session, opens a protected area, and signs out', async ({ page }) => {
  await page.goto('/')
  await login(page, users.administrator.email)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await page.goto('/team')
  await expect(page.getByRole('heading', { name: 'Team' })).toBeVisible()
  await page.goto('/inquiries')
  await expect(page.getByRole('heading', { name: 'Inquiries' })).toBeVisible()
  await page.getByRole('button', { name: 'Account menu' }).click()
  await expect(page.getByText(users.administrator.email)).toBeVisible()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/sign-in$/)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('editor can use mobile navigation and cannot open team or inquiries', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const browserErrors: string[] = []
  page.on('pageerror', error => browserErrors.push(error.name))
  page.on('console', message => { if (message.type() === 'error') browserErrors.push('console error') })
  await page.goto('/')
  await login(page, users.editor.email)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()

  await page.getByRole('button', { name: 'Open navigation' }).focus()
  await page.keyboard.press('Enter')
  const nav = page.getByRole('dialog')
  await expect(nav.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
  await expect(nav.getByText('Inquiries')).toHaveCount(0)
  await expect(nav.getByText('Team', { exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(nav).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeFocused()
  expect(await page.locator('body').evaluate(body => body.scrollWidth)).toBeLessThanOrEqual(390)

  for (const path of ['/team', '/inquiries']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Administrator access required' })).toBeVisible()
  }
  expect(browserErrors).toEqual([])
})

for (const kind of ['nonmember', 'inactive'] as const) {
  test(`${kind} can authenticate but cannot open the workspace`, async ({ page }) => {
    await page.goto('/')
    await login(page, users[kind].email)
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Overview' })).toHaveCount(0)
  })
}

test('a membership check failure closes access and can be retried', async ({ page }) => {
  await page.route('**/rpc/admin_membership_role', route => route.fulfill({ status: 503, json: { message: 'Test outage' } }))
  await page.goto('/')
  await login(page, users.administrator.email)
  await expect(page.getByRole('heading', { name: 'Access could not be verified' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Overview' })).toHaveCount(0)
  await page.unroute('**/rpc/admin_membership_role')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
})

test('revoking membership closes the workspace on focus without a reload', async ({ page }) => {
  await page.goto('/')
  await login(page, users.editor.email)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  sql(`update public.team_members set is_active = false where user_id = '${users.editor.id}';`)
  try {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  } finally {
    sql(`update public.team_members set is_active = true where user_id = '${users.editor.id}';`)
  }
})

test('dashboard uses real counts and displays recent projects', async ({ page }) => {
  const before = counts()
  const errors: string[] = []
  page.on('pageerror', () => errors.push('page error'))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.goto('/')
  await login(page, users.administrator.email)
  const totals = page.getByRole('region', { name: 'Content totals' })
  await expect(totals.locator('.metric-value')).toHaveText(before)
  if (before[0] === '0') await expect(page.getByText('No projects yet')).toBeVisible()
  expect(await page.locator('body').evaluate(body => body.scrollWidth)).toBeLessThanOrEqual(1280)

  sql(`begin;
    insert into public.categories (slug, name_en, name_fr) values ('${titles.slug}', 'Test', 'Test');
    insert into public.event_series (slug) values ('${titles.slug}');
    insert into public.media_assets (media_type, storage_bucket, object_path) values ('image','test-only','${titles.slug}.png');
    insert into public.projects (slug,title_en,title_fr,description_en,description_fr,status,category_id)
      select '${titles.slug}','${titles.project}','Test','Temporary test','Test temporaire','published',id
      from public.categories where slug = '${titles.slug}';
    commit;`)
  try {
    await page.reload()
    await expect(totals.locator('.metric-value')).toHaveText(before.map(value => String(Number(value) + 1)))
    await expect(page.getByText(titles.project)).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    sql(`begin;
      delete from public.projects where slug = '${titles.slug}';
      delete from public.event_series where slug = '${titles.slug}';
      delete from public.categories where slug = '${titles.slug}';
      delete from public.media_assets where storage_bucket = 'test-only' and object_path = '${titles.slug}.png';
      commit;`)
  }
})

test('public self-registration is disabled', async ({ request }) => {
  const status = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  const email = `signup-${suffix}@example.test`
  try {
    const response = await request.post(`${api}/auth/v1/signup`, {
      headers: { apikey: status.PUBLISHABLE_KEY },
      data: { email, password },
    })
    const result = await response.json()
    expect(result.error_code).toBe('signup_disabled')
  } finally {
    sql(`delete from auth.users where email = '${email}';`)
  }
})

test('an expired session with a rejected refresh returns to sign-in', async ({ page }) => {
  await page.goto('/')
  await login(page, users.administrator.email)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await page.route('**/auth/v1/token?grant_type=refresh_token', route => route.fulfill({
    status: 400,
    json: { error_code: 'refresh_token_not_found', msg: 'Refresh token rejected' },
  }))
  await page.evaluate(() => {
    const key = 'bouprod-admin-auth'
    const stored = localStorage.getItem(key)
    if (!stored) throw new Error('Session storage is missing')
    const session = JSON.parse(stored)
    session.expires_at = 1
    localStorage.setItem(key, JSON.stringify(session))
  })
  await page.reload()
  await expect(page).toHaveURL(/\/sign-in$/)
  await expect(page.getByRole('heading', { name: 'Overview' })).toHaveCount(0)
})

test('Projects navigation opens the real empty portfolio for an administrator', async ({ page }) => {
  const expected = sql(`select count(*), count(*) filter (where status='published'),
    count(*) filter (where status='draft'), count(*) filter (where status='archived') from public.projects;`).split('|')
  await page.goto('/')
  await login(page, users.administrator.email)
  await page.getByRole('link', { name: 'View projects' }).click()
  await expect(page).toHaveURL(/\/projects$/)
  await expect(page.getByRole('link', { name: 'Projects', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('region', { name: 'Project totals' }).locator('.metric-value')).toHaveText(expected)
  if (expected[0] === '0') await expect(page.getByRole('heading', { name: 'No projects yet' })).toBeVisible()
})

test('Projects denies visitors and signed-in non-members', async ({ page }) => {
  const reads: string[] = []
  page.on('request', request => { if (new URL(request.url()).pathname === '/rest/v1/projects') reads.push(request.method()) })
  await page.goto('/projects')
  await expect(page).toHaveURL(/\/sign-in$/)
  await login(page, users.nonmember.email)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await page.goto('/projects')
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  expect(reads).toEqual([])
})

test('Projects lets editors search, filter, sort and paginate in either view', async ({ page }) => {
  const key = `listing-${suffix}`
  const marker = `Listing ${suffix}`
  const punctuation = String.raw`"Festival", (100%_*) \ Finale`
  const base = sql(`select count(*), count(*) filter (where status='published'),
    count(*) filter (where status='draft'), count(*) filter (where status='archived') from public.projects;`).split('|')
  sql(`begin;
    insert into public.categories (slug,name_en,name_fr) values ('${key}', '${marker} category','Catégorie');
    insert into public.event_series (slug,title_en) values ('${key}', '${marker} series');
    insert into public.projects (slug,title_en,title_fr,description_en,description_fr,event_date,venue,category_id,event_series_id,is_featured,status)
      select '${key}-'||i, case when i=13 then null else '${marker} '||lpad(i::text,2,'0') end,
      case when i=13 then '${marker} Été' else 'Projet' end, 'Description','Description',
      case when i=13 then null else date '2026-01-01' + i end,
      case when i=1 then $venue$${punctuation}$venue$ end,
      case when i=13 then null else c.id end, case when i=1 then s.id end, i=1,
      case when i=1 then 'published' when i=2 then 'archived' else 'draft' end
      from generate_series(1,13) i cross join public.categories c cross join public.event_series s where c.slug='${key}' and s.slug='${key}';
    insert into public.projects (slug, venue) values ('${key}-untitled', '${marker} only venue');
    commit;`)
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await login(page, users.editor.email)
    await page.getByRole('button', { name: 'Open navigation' }).click()
    await page.getByRole('dialog').getByRole('link', { name: 'Projects', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
    const search = page.getByRole('searchbox', { name: 'Search projects' })
    const results = page.getByRole('region', { name: 'Projects results' })
    const table = results.getByRole('table')
    const rows = table.locator('tbody tr')
    await expect(page.getByRole('region', { name: 'Project totals' }).locator('.metric-value')).toHaveText(
      base.map((value, index) => String(Number(value) + [14, 1, 12, 1][index])),
    )
    await search.fill(marker)
    await page.getByLabel('Sort by').selectOption('oldest')
    await expect(rows).toHaveCount(12)
    await expect(rows.first()).toContainText(marker + ' 01')
    await page.getByRole('button', { name: 'Next' }).click()
    await expect(rows).toHaveCount(2)
    await expect(table.getByText(marker + ' Été')).toBeVisible()
    await expect(table.getByText('Untitled project')).toBeVisible()
    await expect(table.getByText('No category')).toHaveCount(2)
    await expect(table.getByText('No date')).toHaveCount(2)

    await page.getByLabel('Sort by').selectOption('newest')
    await expect(rows.first()).toContainText(marker + ' 12')
    await page.getByLabel('Sort by').selectOption('title')
    await expect(rows.first()).toContainText(marker + ' 01')
    await search.fill(marker + ' ÉtÉ')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText(marker + ' Été')
    await search.fill(punctuation)
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText(marker + ' 01')
    await search.fill(marker + ' 02')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText(/archived/i)

    await search.fill(marker)
    await page.getByLabel('Status', { exact: true }).selectOption('draft')
    await page.getByLabel('Category', { exact: true }).selectOption({ label: marker + ' category' })
    await expect(rows).toHaveCount(10)
    await page.getByLabel('Event series', { exact: true }).selectOption({ label: marker + ' series' })
    await expect(results.getByRole('heading', { name: 'No matching projects' })).toBeVisible()
    await page.getByLabel('Status', { exact: true }).selectOption('published')
    await page.getByLabel('Featured', { exact: true }).selectOption('yes')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText(marker + ' 01')
    await page.getByRole('button', { name: 'Grid view' }).click()
    await expect(results.getByRole('list', { name: 'Project cards' }).getByRole('heading', { name: marker + ' 01' })).toBeVisible()
    await expect(table).toHaveCount(0)
    expect(await page.locator('body').evaluate(body => body.scrollWidth)).toBeLessThanOrEqual(390)
    await page.reload()
    await expect(page.getByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'List view' }).click()
    await expect(table).toBeVisible()
    await page.getByLabel('Featured', { exact: true }).selectOption('yes')
    await page.getByRole('button', { name: 'Reset filters' }).click()
    await expect(page.getByLabel('Featured', { exact: true })).toHaveValue('')
  } finally {
    sql(`begin;
      delete from public.projects where slug like '${key}-%';
      delete from public.event_series where slug = '${key}';
      delete from public.categories where slug = '${key}';
      commit;`)
  }
})

test('Projects reports a listing failure and retries without showing an empty portfolio', async ({ page }) => {
  const path = /\/rest\/v1\/projects\?/
  await page.route(path, route => route.request().method() === 'GET'
    ? route.fulfill({ status: 403, json: { message: 'Test listing failure' } })
    : route.continue())
  await page.goto('/')
  await login(page, users.administrator.email)
  await page.getByRole('link', { name: 'Projects', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveText(/Projects could not be loaded/)
  await expect(page.getByRole('heading', { name: 'No projects yet' })).toHaveCount(0)
  await page.unroute(path)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('region', { name: 'Projects results' })).toHaveAttribute('aria-busy', 'false')
  await expect(page.getByRole('alert')).toHaveCount(0)
})
