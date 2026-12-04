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

test('Project editor creates and reopens an incomplete draft with bilingual content', async ({ page }) => {
  const key = `editor-${suffix}`
  const manual = `manual-${key}`
  const title = `Été / ${key}`
  const titleFr = `Édition ${suffix}`
  try {
    await page.goto('/')
    await login(page, users.editor.email)
    await page.getByRole('link', { name: 'Projects', exact: true }).click()
    await page.getByRole('link', { name: 'New project' }).click()
    await page.getByLabel('English title', { exact: true }).fill(title)
    await expect(page.getByRole('textbox', { name: 'Page URL' })).toBeHidden()
    await page.getByText('Advanced settings', { exact: true }).click()
    await expect(page.locator('#slug')).toHaveAttribute('placeholder', `ete-${key}`)
    await page.locator('#slug').fill(manual)
    await page.getByLabel('English title', { exact: true }).fill(`${title} revised`)
    await expect(page.locator('#slug')).toHaveValue(manual)
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/)
    const projectId = new URL(page.url()).pathname.split('/').at(-1) ?? ''
    await expect(page.getByRole('status')).toHaveText('Draft created.')
    expect(sql(`select status from public.projects where id = '${projectId}';`)).toBe('draft')

    sql(`begin;
      insert into public.categories (slug,name_en,name_fr) values ('${key}','Editor category','Catégorie');
      insert into public.event_series (slug,title_en) values ('${key}','Editor series');
      commit;`)
    await page.reload()
    await page.getByLabel('Primary category').selectOption({ label: 'Editor category' })
    await page.getByLabel('Event series', { exact: true }).selectOption({ label: 'Editor series' })
    await page.getByLabel('English description', { exact: true }).fill('English copy')
    await page.getByLabel("BOUPROD involvement (English)").fill('Sound')
    await page.getByRole('button', { name: 'French', exact: true }).click()
    await page.getByLabel('French title', { exact: true }).fill(titleFr)
    await page.getByLabel('French description', { exact: true }).fill('Texte français')
    await page.getByLabel("BOUPROD involvement (French)").fill('Son')
    await page.getByRole('button', { name: 'English', exact: true }).click()
    await expect(page.getByLabel('English description', { exact: true })).toHaveValue('English copy')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByRole('status')).toHaveText('Changes saved.')

    await page.getByRole('link', { name: 'Overview', exact: true }).click()
    await page.getByRole('link', { name: `${title} revised`, exact: true }).click()
    await page.getByRole('button', { name: 'French', exact: true }).click()
    await expect(page.getByLabel('French title', { exact: true })).toHaveValue(titleFr)
    await expect(page.getByLabel('French description', { exact: true })).toHaveValue('Texte français')
    await expect(page.getByLabel('Primary category').locator('option:checked')).toHaveText('Editor category')
    await expect(page.getByLabel('Event series', { exact: true }).locator('option:checked')).toHaveText('Editor series')
    expect(await page.locator('body').evaluate(body => body.scrollWidth)).toBeLessThanOrEqual(1280)
    await page.locator('main').getByRole('link', { name: 'Projects', exact: true }).click()
    await page.getByRole('searchbox', { name: 'Search projects' }).fill(title)
    await page.getByRole('table').getByRole('link', { name: `${title} revised` }).click()
    await expect(page).toHaveURL(new RegExp(projectId + '$'))
    await page.locator('main').getByRole('link', { name: 'Projects', exact: true }).click()
    await page.getByRole('searchbox', { name: 'Search projects' }).fill(title)
    await page.getByRole('button', { name: 'Grid view' }).click()
    await page.getByRole('list', { name: 'Project cards' }).getByRole('link', { name: `${title} revised` }).click()
    await expect(page).toHaveURL(new RegExp(projectId + '$'))
  } finally {
    sql(`begin;
      delete from public.projects where slug = '${manual}';
      delete from public.categories where slug = '${key}';
      delete from public.event_series where slug = '${key}';
      commit;`)
  }
})

test('Project editor validates data, handles duplicate slugs and retries failed saves on mobile', async ({ page }) => {
  const key = `editor-conflict-${suffix}`
  const retrySlug = `retry-${key}`
  sql(`insert into public.projects (slug) values ('${key}');`)
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await login(page, users.administrator.email)
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
    await page.goto('/projects/new')
    await page.getByText('Advanced settings', { exact: true }).click()
    await page.locator('#slug').fill(key)
    await page.getByRole('checkbox', { name: 'Multi-day event' }).check()
    await page.locator('#event_date').fill('2026-05-25')
    await page.locator('#end_date').fill('2026-05-24')
    await page.locator('#attendance').fill('-2')
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page.locator('#end_date-error')).toBeVisible()
    await expect(page.locator('#attendance-error')).toBeVisible()
    await page.locator('#end_date').fill('2026-05-26')
    await page.locator('#attendance').fill('0')
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page.getByText('This page URL is already in use. Choose another.')).toBeVisible()
    await page.locator('#slug').fill(retrySlug)
    await page.locator('#title_en').fill('Recovery test')
    const path = /\/rest\/v1\/projects\?/
    await page.route(path, route => route.request().method() === 'POST'
      ? route.fulfill({ status: 400, json: { code: 'TEST', message: 'Temporary failure' } })
      : route.continue())
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page.getByRole('alert')).toHaveText('The project could not be saved. Try again.')
    await expect(page.locator('#title_en')).toHaveValue('Recovery test')
    await page.unroute(path)
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page.getByRole('status')).toHaveText('Draft created.')
    expect(await page.locator('body').evaluate(body => body.scrollWidth)).toBeLessThanOrEqual(390)
    expect(sql(`select attendance from public.projects where slug='${retrySlug}';`)).toBe('0')
  } finally {
    sql(`delete from public.projects where slug in ('${key}','${retrySlug}');`)
  }
})

test('Project editor warns before discarding changes and handles missing projects', async ({ page }) => {
  await page.goto('/')
  await login(page, users.administrator.email)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await page.goto('/projects/new')
  await page.locator('#title_en').fill('Unsaved work')
  await page.locator('main').getByRole('link', { name: 'Projects', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Discard unsaved changes?')
  await page.getByRole('button', { name: 'Stay here' }).click()
  await expect(page.locator('#title_en')).toHaveValue('Unsaved work')
  await page.locator('main').getByRole('link', { name: 'Projects', exact: true }).click()
  await page.getByRole('button', { name: 'Discard and leave' }).click()
  await expect(page).toHaveURL(/\/projects$/)
  await page.goto(`/projects/${randomUUID()}`)
  await expect(page.getByRole('heading', { name: 'Project not found' })).toBeVisible()
})

test('Project editor preserves published URLs and status and detects a concurrent edit', async ({ page }) => {
  const key = `published-editor-${suffix}`
  const id = randomUUID()
  sql(`begin;
    insert into public.categories (slug,name_en,name_fr) values ('${key}','Published category','Catégorie');
    insert into public.projects (id, slug, title_en, title_fr, description_en, description_fr, category_id, status,is_featured)
      select '${id}', '${key}', 'Original title', 'Titre', 'Description', 'Description', id, 'published', true
      from public.categories where slug = '${key}';
    commit;`)
  try {
    await page.goto('/')
    await login(page, users.administrator.email)
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
    await page.goto(`/projects/${id}`)
    await expect(page.getByText('Saved changes affect publicly accessible content.')).toBeVisible()
    await page.getByText('Advanced settings', { exact: true }).click()
    await expect(page.locator('#slug')).toBeVisible()
    await expect(page.locator('#slug')).toHaveAttribute('readonly', '')
    await page.locator('#title_en').fill('Changed public title')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByRole('status')).toHaveText('Changes saved.')
    expect(sql(`select status, slug, is_featured from public.projects where id='${id}';`)).toBe(`published|${key}|t`)
    sql(`update public.projects set venue='Concurrent venue' where id='${id}';`)
    await page.locator('#title_en').fill('Keep this unsaved title')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByRole('alert')).toContainText('The project changed')
    await expect(page.locator('#title_en')).toHaveValue('Keep this unsaved title')
    expect(sql(`select title_en, venue from public.projects where id='${id}';`)).toBe('Changed public title|Concurrent venue')
  } finally {
    sql(`begin;
      delete from public.projects where id='${id}';
      delete from public.categories where slug='${key}';
      commit;`)
  }
})

test('Project editor rejects signed-out, non-member and inactive accounts', async ({ page }) => {
  await page.goto('/projects/new')
  await expect(page).toHaveURL(/\/sign-in$/)
  for (const account of [users.nonmember, users.inactive]) {
    await login(page, account.email)
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    await page.goto('/projects/new')
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create draft' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page).toHaveURL(/\/sign-in$/)
  }
})

test('Event dates and automatic page URLs save using the project editor defaults', async ({ page }) => {
  const key = `ux-dates-${suffix}`
  const fixture = randomUUID()
  const legacy = randomUUID()
  sql(`insert into projects (id, slug, title_en, event_date, end_date) values
    ('${fixture}', '${key}', 'Existing URL', '2026-06-29', '2026-07-02'),
    ('${legacy}', null, 'Été ${key}', null, null);`)
  try {
    await page.goto('/')
    await login(page, users.editor.email)
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
    await page.goto('/projects/new')
    const date = page.locator('#event_date')
    const end = page.locator('#end_date')
    const multi = page.getByRole('checkbox', { name: 'Multi-day event' })
    const save = page.getByRole('button', { name: 'Save changes' })
    const readDates = () => sql(`select coalesce(event_date::text, '-'), coalesce(end_date::text, '-') from projects where slug='${key}-2';`)
    await expect(end).toHaveCount(0)
    await expect(page.getByLabel('Event date', { exact: true })).toBeVisible()
    await page.locator('#title_en').fill(key)
    await date.fill('2026-06-20')
    await expect(page.getByText('Needed: Valid saved slug')).toHaveCount(1)
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page.getByRole('status')).toHaveText('Draft created.')
    expect(readDates()).toBe('2026-06-20|2026-06-20')
    await expect(page.getByText('Complete: Valid saved slug')).toHaveCount(1)
    await page.getByText('Advanced settings', { exact: true }).click()
    await expect(page.getByRole('textbox', { name: 'Page URL' })).toHaveValue(key + '-2')
    await date.fill('2026-06-22')
    await save.click()
    await expect(page.getByRole('status')).toHaveText('Changes saved.')
    expect(readDates()).toBe('2026-06-22|2026-06-22')
    await date.fill('')
    await save.click()
    await expect(page.getByRole('status')).toHaveText('Changes saved.')
    expect(readDates()).toBe('-|-')

    await page.goto(`/projects/${fixture}`)
    await expect(multi).toBeChecked()
    await expect(end).toHaveValue('2026-07-02')
    await multi.uncheck()
    await expect(end).toHaveCount(0)
    await multi.check()
    await expect(end).toHaveValue('2026-06-29')
    await end.fill('2026-07-01')
    await date.fill('2026-06-30')
    await expect(end).toHaveValue('2026-07-01')
    await save.click()
    await expect(page.getByRole('status')).toHaveText('Changes saved.')
    await page.reload()
    await expect(multi).toBeChecked()
    await expect(end).toHaveValue('2026-07-01')
    await multi.uncheck()
    await save.click()
    await expect(page.getByRole('status')).toHaveText('Changes saved.')
    expect(sql(`select event_date,end_date from projects where id='${fixture}';`)).toBe('2026-06-30|2026-06-30')

    await page.goto(`/projects/${legacy}`)
    await save.click()
    await expect(page.getByRole('status')).toHaveText('Changes saved.')
    expect(sql(`select slug from projects where id='${legacy}';`)).toBe('ete-' + key)
  } finally {
    sql(`delete from projects where id in ('${fixture}','${legacy}') or slug='${key}-2';`)
  }
})

test('Project grid reserves responsive columns for one or multiple cards', async ({ page }) => {
  const key = `ux-grid-${suffix}`
  sql(`insert into projects (slug, title_en) values ('${key}-one', '${key} first card'), ('${key}-two', '${key} second card');`)
  try {
    await page.goto('/')
    await login(page, users.editor.email)
    await page.getByRole('link', { name: 'Projects', exact: true }).click()
    const search = page.getByRole('searchbox', { name: 'Search projects' })
    await search.fill(key + ' first card')
    await page.getByRole('button', { name: 'Grid view' }).click()
    const grid = page.getByRole('list', { name: 'Project cards' })
    const cards = grid.locator(':scope > li')
    await expect(cards).toHaveCount(1)
    for (const [width, columns] of [[390, 1], [950, 2], [1280, 3], [1540, 4]]) {
      await page.setViewportSize({ width, height: 900 })
      const measurements = await grid.evaluate(element => ({
        columns: getComputedStyle(element).gridTemplateColumns.split(' ').length,
        width: element.getBoundingClientRect().width,
        card: element.firstElementChild!.getBoundingClientRect().width,
      }))
      expect(measurements.columns).toBe(columns)
      expect(Math.abs(measurements.card - measurements.width / columns)).toBeLessThan(14)
    }
    await search.fill(key)
    await expect(cards).toHaveCount(2)
    const sizes = await grid.locator('.project-cover').evaluateAll(covers =>
      covers.map(cover => ({ width: cover.clientWidth, height: cover.clientHeight })),
    )
    expect(sizes[0]).toEqual(sizes[1])
    expect(sizes[0].width / sizes[0].height).toBeCloseTo(16 / 9, 1)
  } finally {
    sql(`delete from projects where slug in ('${key}-one','${key}-two');`)
  }
})
