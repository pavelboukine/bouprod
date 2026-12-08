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
  return sql(`select
    (select count(*) from projects p where p.status='published' and (p.event_series_id is null
      or exists(select 1 from event_series s where s.id=p.event_series_id and s.status='published'))),
    (select count(*) from projects where status='draft'),
    (select count(*) from media_assets),
    (select count(*) from inquiries where status='new');`).split('|')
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
  await expect(page.getByRole('heading', { name: 'Team', exact: true })).toHaveCount(0)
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
  await page.route('**/rest/v1/rpc/list_team_members', async route => {
    const response = await route.fetch()
    if (!response.ok()) return route.fulfill({ response })
    const rows = await response.json() as { email?: string }[]
    return route.fulfill({ response, json: rows.filter(row => row.email?.includes(suffix)) })
  })
  await page.goto('/')
  await login(page, users.administrator.email)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await page.goto('/team')
  await expect(page.getByRole('heading', { name: 'Team', exact: true })).toBeVisible()
  await page.goto('/inquiries')
  await expect(page.getByRole('heading', { name: 'Inquiries' })).toBeVisible()
  await page.getByRole('button', { name: 'Account menu' }).click()
  await expect(page.getByText(users.administrator.email)).toBeVisible()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/sign-in$/)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('editor can open the mobile inbox while Team remains administrator-only', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const browserErrors: string[] = []
  page.on('pageerror', error => browserErrors.push(error.name))
  page.on('console', message => { if (message.type() === 'error') browserErrors.push(message.text() + ' ' + message.location().url.split('?')[0]) })
  await page.goto('/')
  await login(page, users.editor.email)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Content totals' })).toHaveAttribute('aria-busy', 'false')

  await page.getByRole('button', { name: 'Open navigation' }).focus()
  await page.keyboard.press('Enter')
  const nav = page.getByRole('dialog')
  await expect(nav.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
  await expect(nav.getByRole('link', { name: 'Inquiries' })).toBeVisible()
  await expect(nav.getByText('Team', { exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(nav).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeFocused()
  expect(await page.locator('body').evaluate(body => body.scrollWidth)).toBeLessThanOrEqual(390)

  await page.goto('/team')
  await expect(page.getByRole('heading', { name: 'Administrator access required' })).toBeVisible()
  await page.getByRole('button', { name: 'Open navigation' }).click()
  await nav.getByRole('link', { name: 'Inquiries' }).click()
  await expect(nav).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Inquiries' })).toBeVisible()
  await page.getByRole('button', { name: 'Open navigation' }).click()
  await expect(nav.getByRole('link', { name: 'Inquiries' })).toHaveAttribute('aria-current', 'page')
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
  if (sql('select count(*) from projects;') === '0') await expect(page.getByText('No projects yet')).toBeVisible()
  expect(await page.locator('body').evaluate(body => body.scrollWidth)).toBeLessThanOrEqual(1280)

  sql(`begin;
    insert into public.categories (slug, name_en, name_fr) values ('${titles.slug}', 'Test', 'Test');
    insert into public.event_series (slug) values ('${titles.slug}');
    insert into public.media_assets (media_type, storage_bucket, object_path) values ('image','test-only','${titles.slug}.png');
    insert into public.projects (slug,title_en,title_fr,description_en,description_fr,status,category_id,event_series_id)
      select '${titles.slug}','${titles.project}','Test','Temporary test','Test temporaire','published',c.id,s.id
      from public.categories c cross join public.event_series s where c.slug = '${titles.slug}' and s.slug = '${titles.slug}';
    insert into public.inquiries (first_name,last_name,email,inquiry_type,message,language)
      values ('Overview','Fixture','${suffix}@overview.example.test','general','Test only','en');
    insert into public.inquiry_notifications(inquiry_id,status,attempts,last_error)
      select id,'failed',1,'provider_unavailable' from inquiries where email='${suffix}@overview.example.test';
    commit;`)
  try {
    await page.reload()
    await expect(totals.locator('.metric-value')).toHaveText(before.map((value, index) => String(Number(value) + (index >= 2 ? 1 : 0))))
    await expect(page.getByText(titles.project)).toBeVisible()
    await expect(page.getByText('Hidden by series', { exact: true })).toBeVisible()
    await expect(page.getByText(/failed email notification/)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Create project' })).toHaveAttribute('href', '/projects/new')
    await expect(page.getByRole('link', { name: 'Upload media' })).toHaveAttribute('href', '/media')
    await expect(page.getByRole('link', { name: 'Review inquiries' })).toHaveAttribute('href', '/inquiries')
    await expect(page.getByRole('link', { name: 'Manage featured work' })).toHaveAttribute('href', '/projects/featured')
    expect(errors).toEqual([])
  } finally {
    sql(`begin;
      delete from public.inquiries where email = '${suffix}@overview.example.test';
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
    await expect(page.getByRole('status').filter({ hasText: 'Draft created.' })).toBeVisible()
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
    await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()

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
    await expect(page.getByRole('status').filter({ hasText: 'Draft created.' })).toBeVisible()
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
    await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()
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
    await expect(page.getByText('Needed: Valid saved page URL')).toHaveCount(1)
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Draft created.' })).toBeVisible()
    expect(readDates()).toBe('2026-06-20|2026-06-20')
    await expect(page.getByText('Complete: Valid saved page URL')).toHaveCount(1)
    await page.getByText('Advanced settings', { exact: true }).click()
    await expect(page.getByRole('textbox', { name: 'Page URL' })).toHaveValue(key + '-2')
    await date.fill('2026-06-22')
    await save.click()
    await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()
    expect(readDates()).toBe('2026-06-22|2026-06-22')
    await date.fill('')
    await save.click()
    await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()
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
    await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()
    await page.reload()
    await expect(multi).toBeChecked()
    await expect(end).toHaveValue('2026-07-01')
    await multi.uncheck()
    await save.click()
    await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()
    expect(sql(`select event_date,end_date from projects where id='${fixture}';`)).toBe('2026-06-30|2026-06-30')

    await page.goto(`/projects/${legacy}`)
    await save.click()
    await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()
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

test('Categories and event series are protected by active staff membership', async ({ page }) => {
  for (const path of ['/categories', '/event-series/new']) {
    await page.goto(path)
    await expect(page).toHaveURL(/\/sign-in$/)
  }
  await login(page, users.nonmember.email)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  for (const path of ['/categories', '/event-series']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  }
})

test('Categories support bilingual names, order, safe URLs and administrator-only deletion', async ({ page }) => {
  test.setTimeout(60_000)
  const marker = `Taxonomy ${randomUUID()}`
  const slug = marker.toLowerCase().replace(' ', '-')
  const setupProject = randomUUID()
  try {
    await page.goto('/sign-in')
    await login(page, users.editor.email)
    await page.getByRole('link', { name: 'Categories', exact: true }).click()
    await page.getByRole('link', { name: 'New category' }).click()
    await page.getByRole('button', { name: 'Create category' }).click()
    await expect(page.getByText('English is required.')).toBeVisible()
    await expect(page.getByText('French is required.')).toBeVisible()
    await page.getByLabel('English name').fill(marker)
    await page.getByLabel('French name').fill('Catégorie A')
    await page.getByLabel('Display order').fill('-2147483647')
    await expect(page.locator('#slug')).toBeHidden()
    await page.getByRole('button', { name: 'Create category' }).click()
    await expect(page.getByRole('heading', { name: marker, exact: true })).toBeVisible()
    const firstId = sql(`select id from categories where slug='${slug}';`)
    expect(firstId).toMatch(/^[0-9a-f-]{36}$/)
    await expect(page.getByText('Only administrators can delete it.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Delete category' })).toHaveCount(0)

    await page.getByLabel('English name').fill(marker + ' revised')
    await page.getByLabel('French name').fill('Catégorie révisée')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Changes saved.')).toBeVisible()
    expect(sql(`select slug || '|' || name_fr from categories where id='${firstId}';`)).toBe(`${slug}|Catégorie révisée`)
    await page.locator('main').getByRole('link', { name: 'Categories', exact: true }).click()
    await page.getByRole('link', { name: 'New category' }).click()
    await page.getByLabel('English name').fill(marker)
    await page.getByLabel('French name').fill('Catégorie B')
    await page.getByLabel('Display order').fill('-2147483648')
    await page.getByRole('button', { name: 'Create category' }).click()
    await expect(page.getByRole('heading', { name: marker, exact: true })).toBeVisible()
    const secondId = sql(`select id from categories where slug='${slug}-2';`)
    expect(secondId).toMatch(/^[0-9a-f-]{36}$/)
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    await login(page, users.administrator.email)
    await page.getByRole('link', { name: 'Categories', exact: true }).click()
    const rows = page.getByRole('table').locator('tbody tr')
    await expect(rows.first()).toContainText('Catégorie B')
    await expect(rows.nth(1)).toContainText('Catégorie révisée')
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 950 })
      expect(await page.locator('body').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width)
      if (process.env.BOUPROD_TAXONOMY_SCREENSHOTS) {
        await page.locator('main').screenshot({ path: `${process.env.BOUPROD_TAXONOMY_SCREENSHOTS}/categories-${width}.png` })
      }
    }
    await page.setViewportSize({ width: 1440, height: 950 })

    sql(`insert into projects(id, slug, category_id) values ('${setupProject}', '${slug}-project', '${firstId}');`)
    await page.reload()
    const referenced = rows.filter({ hasText: 'Catégorie révisée' })
    await expect(referenced.getByRole('cell').last()).toHaveText('1')
    await referenced.getByRole('link').click()
    await expect(page.getByText('1 project uses this category.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Delete category' })).toHaveCount(0)

    await page.goto('/categories/' + secondId)
    const deleteCategory = page.getByRole('button', { name: 'Delete category' })
    await deleteCategory.click()
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Delete this category?' })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(deleteCategory).toBeVisible()
    await deleteCategory.click()
    sql(`update projects set category_id='${secondId}' where id='${setupProject}';`)
    await page.getByRole('button', { name: 'Confirm deletion' }).click()
    await expect(page.getByRole('alert')).toContainText('Projects now use this category')
    await expect(page.getByText('1 project uses this category.')).toBeVisible()
    sql(`update projects set category_id='${firstId}' where id='${setupProject}';`)
    await page.reload()
    await deleteCategory.click()
    await page.getByRole('button', { name: 'Confirm deletion' }).click()
    await expect(page).toHaveURL(/\/categories$/)
    expect(sql(`select count(*) from categories where id='${secondId}';`)).toBe('0')
  } finally {
    sql(`delete from projects where id='${setupProject}'; delete from categories where slug in ('${slug}','${slug}-2');`)
  }
})

test('Event series drafts support bilingual editing, retries, ordering, search and concurrent edit protection', async ({ page }) => {
  test.setTimeout(60_000)
  const marker = `Série ${randomUUID()}`
  const french = marker + ' français'
  let id = ''
  try {
    await page.goto('/sign-in')
    await login(page, users.editor.email)
    await page.getByRole('link', { name: 'Event series', exact: true }).click()
    await page.getByRole('link', { name: 'New event series' }).click()
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page.getByRole('heading', { name: 'Untitled event series' })).toBeVisible()
    id = new URL(page.url()).pathname.split('/').at(-1)!
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect(sql(`select status || '|' || (title_en is null) from event_series where id='${id}';`)).toBe('draft|true')
    await expect(page.getByRole('button', { name: 'Delete event series' })).toHaveCount(0)
    await page.getByLabel('English title').fill(marker)
    await page.getByLabel('English description').fill('English series copy')
    await page.getByRole('button', { name: 'French', exact: true }).click()
    await page.getByLabel('French title').fill(french)
    await page.getByLabel('French description').fill('Contenu français')
    await page.getByLabel('Display order').fill('-123')
    await page.locator('main').getByRole('link', { name: 'Event series', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Discard unsaved changes?' })).toBeVisible()
    await page.getByRole('button', { name: 'Stay here' }).click()
    await expect(page.getByLabel('French description')).toHaveValue('Contenu français')
    await page.route('**/rest/v1/event_series?*', route => route.request().method() === 'PATCH'
      ? route.fulfill({ status: 500, json: { code: 'XX000' } }) : route.fallback(), { times: 1 })
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByRole('alert')).toContainText('Could not save')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Changes saved.')).toBeVisible()

    await page.locator('main').getByRole('link', { name: 'Event series', exact: true }).click()
    const search = page.getByRole('searchbox', { name: 'Search event series' })
    await search.fill(french)
    const cards = page.getByRole('list', { name: 'Event series cards' })
    await expect(cards.getByRole('listitem')).toHaveCount(1)
    await page.getByLabel('Status', { exact: true }).selectOption('published')
    await expect(page.getByText('No matching event series.')).toBeVisible()
    await page.getByLabel('Status', { exact: true }).selectOption('draft')
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 950 })
      await expect(cards.getByRole('listitem')).toHaveCount(1)
      expect(await page.locator('body').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width)
      const bounds = await cards.getByRole('listitem').boundingBox()
      expect(bounds?.width).toBeLessThanOrEqual(336)
      if (process.env.BOUPROD_TAXONOMY_SCREENSHOTS) {
        await page.locator('main').screenshot({ path: `${process.env.BOUPROD_TAXONOMY_SCREENSHOTS}/series-list-${width}.png` })
      }
    }
    await cards.getByRole('link', { name: marker, exact: true }).click()
    await page.getByRole('button', { name: 'French', exact: true }).click()
    await expect(page.getByLabel('French description')).toHaveValue('Contenu français')
    await expect(page.getByLabel('Display order')).toHaveValue('-123')
    await page.getByLabel('French title').fill('Unsaved French title')
    sql(`update event_series set title_en='Concurrent series edit' where id='${id}';`)
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByRole('alert')).toContainText('This record changed')
    await expect(page.getByLabel('French title')).toHaveValue('Unsaved French title')
    expect(sql(`select title_en || '|' || status from event_series where id='${id}';`)).toBe('Concurrent series edit|draft')
  } finally {
    if (id) sql(`delete from event_series where id='${id}';`)
  }
})

test('Event series manages editions with covers, guarded associations and public visibility', async ({ page }) => {
  test.setTimeout(65_000)
  page.setDefaultTimeout(8000)
  const marker = `Editions ${randomUUID()}`
  const key = marker.toLowerCase().replace(' ', '-')
  const [series, otherSeries, category, cover, published, standalone, race, undated, unusedSeries] = Array.from({ length: 9 }, () => randomUUID())
  const object = `assets/${cover}.png`
  const thumbnail = `assets/${cover}.thumb.png`
  const status = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  expect(status.API_URL.replace('localhost', '127.0.0.1')).toBe(api)
  const privileged = createClient(api, status.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const anonymous = createClient(api, status.PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  try {
    await page.goto('/sign-in')
    await login(page, users.administrator.email)
    await expect(page.getByRole('link', { name: 'Event series', exact: true })).toBeVisible()
    const png = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 360
      const paint = canvas.getContext('2d')!
      paint.fillStyle = '#7552a0'
      paint.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL().split(',')[1]
    }), 'base64')
    for (const name of [object, thumbnail]) {
      const uploaded = await privileged.storage.from('bouprod-media').upload(name, png, { contentType: 'image/png' })
      expect(uploaded.error).toBeNull()
    }
    sql(`begin;
      insert into categories(id,slug,name_en,name_fr) values ('${category}','${key}','${marker} category','Catégorie test');
      insert into event_series(id,slug,title_en) values ('${series}','${key}','${marker}'), ('${otherSeries}','${key}-other','${marker} other');
      insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,event_date,end_date,status)
      values
        ('${published}','${key}-dated','${marker} dated','Titre','Copy','Texte','${category}','${series}','2026-08-08','2026-08-10','published'),
        ('${standalone}','${key}-standalone','${marker} standalone',null,null,null,null,null,'2026-07-01',null,'draft'),
        ('${race}','${key}-race','${marker} race',null,null,null,null,null,null,null,'draft'),
        ('${undated}','${key}-undated','${marker} undated',null,null,null,null,'${series}',null,null,'draft');
      insert into media_assets(id,media_type,storage_bucket,object_path,thumbnail_object_path,thumbnail_size_bytes)
        values ('${cover}','image','bouprod-media','${object}','${thumbnail}',${png.length});
      insert into project_media(project_id,media_asset_id,placement) values ('${published}','${cover}','cover');
      commit;`)
    const publicProject = await anonymous.from('projects').select('id').eq('id', published)
    expect(publicProject.error).toBeNull()
    expect(publicProject.data).toEqual([])
    expect((await anonymous.storage.from('bouprod-media').createSignedUrl(thumbnail, 120)).error).toBeTruthy()

    await page.getByRole('link', { name: 'Event series', exact: true }).click()
    await page.getByRole('searchbox', { name: 'Search event series' }).fill(marker)
    const card = page.getByRole('list', { name: 'Event series cards' }).getByRole('listitem').filter({ has: page.getByRole('link', { name: marker, exact: true }) })
    await expect(card).toContainText('2 projects · 1 published')
    await card.getByRole('link').click()
    await expect(page.getByText('2 projects use this event series.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Delete event series' })).toHaveCount(0)
    await expect(page.getByText(/Its projects stay hidden from the public/)).toBeVisible()
    const editions = page.getByRole('list', { name: 'Edition projects' })
    const dated = editions.getByRole('listitem').first()
    await expect(dated).toContainText('dated')
    await expect(dated).toContainText(/Aug.*8.*10.*2026/)
    await expect(dated).toContainText('published')
    const thumb = dated.locator('img')
    await dated.scrollIntoViewIfNeeded()
    await expect(thumb).toHaveAttribute('src', new RegExp(cover + '\\.thumb\\.png'))
    await expect.poll(() => thumb.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(640)
    await expect(editions.getByRole('listitem').last()).toContainText('No date')

    await page.getByRole('button', { name: 'Associate existing project' }).click()
    const picker = page.getByRole('dialog')
    await picker.getByRole('searchbox').fill(marker)
    await expect(picker.getByRole('radio')).toHaveCount(2)
    await picker.getByRole('radio', { name: new RegExp(marker + ' race') }).check()
    sql(`update projects set event_series_id='${otherSeries}' where id='${race}';`)
    await picker.getByRole('button', { name: 'Associate project' }).click()
    await expect(picker.getByRole('alert')).toContainText('joined another series')
    await expect(picker.getByRole('radio', { name: new RegExp(marker + ' race') })).toHaveCount(0)
    await picker.getByRole('radio', { name: new RegExp(marker + ' standalone') }).check()
    await picker.getByRole('button', { name: 'Associate project' }).click()
    await expect(editions.getByRole('link', { name: marker + ' standalone' })).toBeVisible()
    await expect(page.getByText('3 projects use this event series.')).toBeVisible()
    expect(sql(`select event_series_id from projects where id='${race}';`)).toBe(otherSeries)

    await page.getByRole('link', { name: 'New project', exact: true }).click()
    await expect(page.getByLabel('Event series', { exact: true })).toHaveValue(series)
    await page.getByLabel('English title').fill(marker + ' new')
    await page.getByLabel('Primary category', { exact: true }).selectOption(category)
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page.getByRole('heading', { name: marker + ' new' })).toBeVisible()
    expect(sql(`select event_series_id || '|' || status from projects where slug='${key}-new';`)).toBe(`${series}|draft`)

    await page.goto('/projects/' + published)
    await expect(page.getByText(/Projects in this draft series stay hidden/)).toBeVisible()
    await page.getByLabel('Event series', { exact: true }).selectOption(otherSeries)
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Confirm the change to this project’s existing event series.')).toBeVisible()
    expect(sql(`select event_series_id from projects where id='${published}';`)).toBe(series)
    await page.getByRole('checkbox', { name: 'Confirm change to this project’s existing event series' }).check()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Changes saved.')).toBeVisible()
    expect(sql(`select event_series_id from projects where id='${published}';`)).toBe(otherSeries)

    sql(`insert into event_series(id,slug,title_en) values ('${unusedSeries}','${key}-unused','${marker} unused');`)
    await page.goto('/event-series/' + unusedSeries)
    await page.getByRole('button', { name: 'Delete event series' }).click()
    await page.getByRole('button', { name: 'Confirm deletion' }).click()
    await expect(page).toHaveURL(/\/event-series$/)
    expect(sql(`select count(*) from event_series where id='${unusedSeries}';`)).toBe('0')
  } finally {
    sql(`begin;
      delete from projects where slug like '${key}-%';
      delete from event_series where id in ('${series}','${otherSeries}','${unusedSeries}');
      delete from categories where id='${category}';
      delete from media_assets where id='${cover}';
      commit;`)
    expect((await privileged.storage.from('bouprod-media').remove([object, thumbnail])).error).toBeNull()
  }
})

test('Project editor refreshes new category and series options without losing unsaved content', async ({ page }) => {
  const marker = `Setup ${randomUUID()}`
  const key = marker.toLowerCase().replace(' ', '-')
  const [category, series] = [randomUUID(), randomUUID()]
  let simulateEmpty = true
  await page.route(/\/rest\/v1\/(categories|event_series)\?/, route =>
    simulateEmpty ? route.fulfill({ json: [] }) : route.continue())
  try {
    await page.goto('/sign-in')
    await login(page, users.editor.email)
    await page.getByRole('link', { name: 'Projects', exact: true }).click()
    await page.getByRole('link', { name: 'New project', exact: true }).click()
    await page.getByLabel('English title').fill(marker)
    await expect(page.getByRole('link', { name: 'Manage categories (opens in a new tab)' })).toHaveAttribute('target', '_blank')
    await expect(page.getByRole('link', { name: 'Manage event series (opens in a new tab)' })).toHaveAttribute('href', '/event-series')
    sql(`insert into categories(id,slug,name_en,name_fr) values ('${category}','${key}','${marker} category','Catégorie');
      insert into event_series(id,slug,title_en) values ('${series}','${key}','${marker} series');`)
    simulateEmpty = false
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.getByLabel('Primary category').locator(`option[value="${category}"]`)).toHaveText(marker + ' category')
    await expect(page.getByLabel('Event series', { exact: true }).locator(`option[value="${series}"]`)).toHaveText(marker + ' series')
    await expect(page.getByLabel('English title')).toHaveValue(marker)
    await expect(page.getByLabel('Event series', { exact: true })).toHaveValue('')
  } finally {
    sql(`delete from categories where id='${category}'; delete from event_series where id='${series}';`)
  }
})

test('Project preview and featured work require active staff membership', async ({ page }) => {
  const preview = '/projects/' + randomUUID() + '/preview'
  await page.goto(preview)
  await expect(page).toHaveURL(/\/sign-in$/)
  await login(page, users.nonmember.email)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  for (const path of [preview, '/projects/featured']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  }
})

test('Organization routes require active staff membership', async ({ page }) => {
  await page.goto('/organizations/featured')
  await expect(page).toHaveURL(/\/sign-in$/)
  await login(page, users.nonmember.email)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  for (const path of ['/organizations', '/organizations/new', '/organizations/featured']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  }
})

test('Testimonial routes deny unauthenticated and nonstaff access', async ({ page }) => {
  await page.goto('/testimonials/new')
  await expect(page).toHaveURL(/\/sign-in$/)
  await login(page, users.nonmember.email)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  for (const path of ['/testimonials', '/testimonials/new', '/testimonials/order']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  }
})

test('Testimonial editor saves incomplete drafts, preserves original wording and controls publication', async ({ page }) => {
  test.setTimeout(60_000)
  const marker = 'Testimonial fixture ' + randomUUID().slice(0, 10)
  const originalQuote = '  Formulation originale [' + marker + ']\nDeuxième ligne.  '
  let id = ''
  try {
    await page.goto('/sign-in')
    await login(page, users.editor.email)
    await page.getByRole('link', { name: 'Testimonials', exact: true }).click()
    await page.getByRole('link', { name: 'New testimonial' }).click()
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page.getByRole('heading', { name: 'Untitled testimonial' })).toBeVisible()
    id = new URL(page.url()).pathname.split('/').at(-1)!
    expect(id).toMatch(/^[a-f0-9-]{36}$/)
    const publish = page.getByRole('button', { name: 'Publish testimonial', exact: true })
    await expect(publish).toBeDisabled()
    await page.getByLabel('Client display name').fill(marker)
    await page.getByLabel('Original language', { exact: true }).selectOption('fr')
    await page.getByLabel('Website placement', { exact: true }).selectOption('weddings')
    await page.getByLabel('English subtitle').fill('Translated subtitle')
    await page.getByLabel('English testimonial', { exact: true }).fill('English translation')
    await expect(page.getByText('Translation', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'French', exact: true }).click()
    await page.getByLabel('French subtitle').fill('Sous-titre')
    await page.getByLabel('French testimonial', { exact: true }).fill(originalQuote)
    await expect(page.getByText('Original wording', { exact: true })).toBeVisible()
    await page.getByLabel('Include on the homepage').check()
    await page.locator('main').getByRole('link', { name: 'Testimonials', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Discard unsaved changes?' })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByLabel('French testimonial', { exact: true })).toHaveValue(originalQuote)

    const save = page.getByRole('button', { name: 'Save changes' })
    await page.route('**/rest/v1/testimonials?*', route => route.request().method() === 'PATCH'
      ? route.fulfill({ status: 500, json: { code: 'XX000' } }) : route.fallback(), { times: 1 })
    await save.click()
    await expect(page.getByRole('alert')).toContainText('Could not save')
    await expect(page.getByLabel('French testimonial', { exact: true })).toHaveValue(originalQuote)
    await save.click()
    await expect(page.getByText('Changes saved.')).toBeVisible()
    await expect(publish).toBeDisabled()
    expect(sql(`select original_language || '|' || is_featured || '|' || status from testimonials where id='${id}';`)).toBe('fr|true|draft')
    expect(sql(`select quote_fr = E'  Formulation originale [${marker}]\\nDeuxième ligne.  ' from testimonials where id='${id}';`)).toBe('t')

    await page.getByRole('checkbox', { name: 'The client gave permission to publish this testimonial' }).check()
    await expect(publish).toBeDisabled()
    await expect(page.getByText('Save your changes before changing publication status.')).toBeVisible()
    await save.click()
    await publish.click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Testimonial published.', { exact: true })).toBeVisible()
    await expect(page.getByText('Public', { exact: true })).toBeVisible()
    if (process.env.BOUPROD_TESTIMONIAL_SCREENSHOTS) {
      for (const width of [1440, 1024, 390]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await page.locator('body').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width)
        await page.locator('main').screenshot({ path: `${process.env.BOUPROD_TESTIMONIAL_SCREENSHOTS}/editor-${width}.png` })
      }
      await page.setViewportSize({ width: 1280, height: 900 })
    }
    const publishedAt = sql(`select published_at::text from testimonials where id='${id}';`)
    expect(publishedAt).toBeTruthy()
    await page.getByRole('button', { name: 'Return to draft' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Testimonial returned to draft.')).toBeVisible()
    await page.getByRole('button', { name: 'Archive testimonial' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Testimonial archived.')).toBeVisible()
    expect(sql(`select published_at::text from testimonials where id='${id}';`)).toBe(publishedAt)
    await expect(page.getByRole('button', { name: 'Delete testimonial' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Republish testimonial' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Testimonial published.', { exact: true })).toBeVisible()
    expect(sql(`select published_at::text from testimonials where id='${id}';`)).not.toBe(publishedAt)

    await page.getByLabel('Client display name').fill(marker + ' unsaved')
    sql(`update testimonials set subtitle_en='Concurrent edit' where id='${id}';`)
    await save.click()
    await expect(page.getByRole('alert')).toContainText('changed in another session')
    await expect(page.getByLabel('Client display name')).toHaveValue(marker + ' unsaved')
  } finally {
    if (id) sql(`delete from testimonials where id='${id}';`)
  }
})

test('Testimonial visibility follows its links and deletion preserves associated content', async ({ page }) => {
  test.setTimeout(65_000)
  page.setDefaultTimeout(10000)
  const [category, series, project, organization, testimonial] = Array.from({ length: 5 }, () => randomUUID())
  const marker = 'Linked testimonial ' + testimonial.slice(0, 8)
  const key = 'testimonial-fixture-' + testimonial
  const status = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  expect(status.API_URL.replace('localhost', '127.0.0.1')).toBe(api)
  const anonymous = createClient(api, status.PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const publicTestimonial = () => anonymous.from('public_testimonials').select('id,project_id,organization_id')
    .eq('id', testimonial).throwOnError()
  sql(`begin;
    insert into categories(id,slug,name_en,name_fr) values ('${category}','${key}','Test','Essai');
    insert into event_series(id,slug,title_en,title_fr,description_en,description_fr)
      values ('${series}','${key}','Series','Série','Copy','Texte');
    insert into projects(id,slug,title_en,title_fr,description_en,description_fr,category_id,event_series_id,status)
      values ('${project}','${key}','${marker} edition','Édition','Copy','Texte','${category}','${series}','published');
    insert into organizations(id,name,status,is_featured) values ('${organization}','${marker} organization','draft',true);
    insert into testimonials(id,display_name,quote_en,quote_fr,original_language,status,permission_to_publish)
      values ('${testimonial}','${marker}','Fixture copy','Texte','fr','published',true);
    commit;`)
  try {
    await page.goto('/sign-in')
    await login(page, users.administrator.email)
    await page.getByRole('link', { name: 'Testimonials', exact: true }).click()
    await page.goto('/testimonials/' + testimonial)
    expect((await publicTestimonial()).data).toEqual([{ id: testimonial, project_id: null, organization_id: null }])
    await page.getByLabel('Project', { exact: true }).selectOption(project)
    await page.getByLabel('Organization', { exact: true }).selectOption(organization)
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Hidden by a linked record', { exact: true })).toBeVisible()
    expect((await publicTestimonial()).data).toEqual([])

    sql(`update event_series set status='published' where id='${series}';`)
    expect((await publicTestimonial()).data).toEqual([])
    sql(`update organizations set status='published' where id='${organization}';`)
    expect((await publicTestimonial()).data).toEqual([{ id: testimonial, project_id: project, organization_id: organization }])
    expect((await anonymous.from('testimonials').select('permission_to_publish').eq('id', testimonial)).error?.code).toBe('42501')
    await page.reload()
    await expect(page.getByText('Public', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Delete testimonial' })).toHaveCount(0)

    await page.goto('/organizations/' + organization)
    await page.getByRole('button', { name: 'Delete organization' }).click()
    await page.getByRole('button', { name: 'Delete permanently' }).click()
    await expect(page.getByRole('alert')).toContainText('testimonials reference this organization')
    await page.getByRole('link', { name: 'View linked testimonials' }).click()
    await expect(page.getByRole('link', { name: marker, exact: true })).toBeVisible()

    await page.goto('/projects/' + project)
    await page.getByRole('button', { name: 'Archive project' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Project archived.')).toBeVisible()
    expect((await publicTestimonial()).data).toEqual([])
    await page.getByRole('button', { name: 'Delete project', exact: true }).click()
    await page.getByRole('button', { name: 'Delete permanently' }).click()
    await expect(page.getByRole('alert')).toContainText('Testimonials reference this project')
    await page.getByRole('link', { name: 'View linked testimonials' }).click()
    await page.getByRole('link', { name: marker, exact: true }).click()
    await expect(page.getByText('Hidden by a linked record', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Archive testimonial' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('Testimonial archived.')).toBeVisible()
    await page.getByRole('button', { name: 'Delete testimonial' }).click()
    await page.getByRole('button', { name: 'Delete permanently' }).click()
    await expect(page).toHaveURL(/\/testimonials$/)
    expect(sql(`select (select count(*) from projects where id='${project}')
      + (select count(*) from organizations where id='${organization}');`)).toBe('2')
  } finally {
    sql(`delete from testimonials where id='${testimonial}'; delete from projects where id='${project}';
      delete from event_series where id='${series}'; delete from organizations where id='${organization}';
      delete from categories where id='${category}';`)
  }
})

test('Testimonials filter by quote, placement and homepage and preserve responsive ordering', async ({ page }) => {
  test.setTimeout(55_000)
  const ids = Array.from({ length: 3 }, () => randomUUID())
  const marker = 'Testimonial order ' + ids[0].slice(0, 8)
  const names = ['one', 'two', 'three'].map(part => marker + ' ' + part)
  const external = Number(sql('select count(*) from testimonials;'))
  sql(`insert into testimonials(id,display_name,quote_fr,placement,display_order,is_featured) values
    ('${ids[0]}','${names[0]}','Texte distinctif ${ids[0].slice(0,8)}','weddings',10,true),
    ('${ids[1]}','${names[1]}','Texte deux','production',20,false),
    ('${ids[2]}','${names[2]}','Texte trois','general',30,false);`)
  try {
    await page.goto('/sign-in')
    await login(page, users.editor.email)
    await page.getByRole('link', { name: 'Testimonials', exact: true }).click()
    if (external) {
      // Keep fixture order changes separate from previously curated testimonials.
      // pgTAP runs the actual ordering transaction against the complete snapshot.
      await page.route('**/rest/v1/testimonials?**', route => {
        const url = new URL(route.request().url())
        if (route.request().method() === 'GET') url.searchParams.set('id', `in.(${ids.join(',')})`)
        return route.continue({ url: url.toString() })
      })
      await page.route('**/rest/v1/rpc/save_testimonial_order', route => {
        const { desired_order: desired } = route.request().postDataJSON() as { desired_order: string[] }
        expect(desired.every(id => ids.includes(id))).toBe(true)
        sql(desired.map((id, index) => `update testimonials set display_order=${index} where id='${id}';`).join('\n'))
        return route.fulfill({ status: 204 })
      })
    }
    const search = page.getByRole('searchbox', { name: 'Search testimonials' })
    await search.fill('Texte distinctif ' + ids[0].slice(0, 8))
    const list = page.getByRole('list', { name: 'Testimonials', exact: true })
    await expect(list.getByRole('link')).toHaveText([names[0]])
    await page.getByLabel('Placement', { exact: true }).selectOption('production')
    await expect(page.getByText('No matching testimonials.')).toBeVisible()
    await page.getByLabel('Placement', { exact: true }).selectOption('weddings')
    await page.getByLabel('Featured', { exact: true }).selectOption('no')
    await expect(page.getByText('No matching testimonials.')).toBeVisible()
    await page.getByLabel('Featured', { exact: true }).selectOption('yes')
    await expect(list.getByRole('link')).toHaveText([names[0]])
    await page.getByLabel('Status', { exact: true }).selectOption('published')
    await expect(page.getByText('No matching testimonials.')).toBeVisible()
    await page.getByLabel('Status', { exact: true }).selectOption('draft')

    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(list.getByRole('link')).toHaveText([names[0]])
      expect(await page.locator('body').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width)
      if (process.env.BOUPROD_TESTIMONIAL_SCREENSHOTS) {
        await page.locator('main').screenshot({ path: `${process.env.BOUPROD_TESTIMONIAL_SCREENSHOTS}/testimonials-${width}.png` })
      }
    }
    await page.getByRole('link', { name: 'Arrange testimonials' }).click()
    const ordered = page.getByRole('list', { name: 'Testimonial order' })
    await expect(ordered.getByRole('link')).toHaveText(names)
    await page.route('**/rest/v1/rpc/save_testimonial_order', route =>
      route.fulfill({ status: 409, json: { code: '40001' } }), { times: 1 })
    const up = page.getByRole('button', { name: `Move ${names[1]} earlier` })
    await up.click()
    await expect(page.getByRole('alert')).toContainText('changed in another session')
    await expect(ordered.getByRole('link')).toHaveText(names)
    await up.click()
    await expect(ordered.getByRole('link')).toHaveText([names[1], names[0], names[2]])
    await page.reload()
    await expect(ordered.getByRole('link')).toHaveText([names[1], names[0], names[2]])
    expect(sql(`select status from testimonials where id='${ids[0]}';`)).toBe('draft')
  } finally {
    sql(`delete from testimonials where id in (${ids.map(id => "'" + id + "'").join(',')});`)
  }
})

test('Music routes deny signed-out, nonmember and inactive access', async ({ page }) => {
  await page.goto('/music/new')
  await expect(page).toHaveURL(/\/sign-in$/)
  for (const account of [users.nonmember, users.inactive]) {
    await login(page, account.email)
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    await page.goto('/music/order')
    await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page).toHaveURL(/\/sign-in$/)
  }
})

test('DJ set editor validates YouTube URLs and supports drafts, playback preview and publishing', async ({ page }) => {
  test.setTimeout(65_000)
  const video = randomBytes(8).toString('base64url')
  const duplicate = randomBytes(8).toString('base64url')
  const existing = randomUUID()
  const marker = 'DJ set fixture ' + existing.slice(0, 8)
  let id = ''
  let embeds = 0
  await page.route('https://i.ytimg.com/**', route => route.fulfill({ status: 404 }))
  await page.route('https://www.youtube-nocookie.com/**', route => {
    embeds++
    return route.fulfill({ contentType: 'text/html', body: '<p>Mock player response</p>' })
  })
  sql(`insert into dj_sets(id,title,youtube_video_id) values ('${existing}','${marker} duplicate','${duplicate}');`)
  try {
    await page.goto('/sign-in')
    await login(page, users.editor.email)
    await page.getByRole('link', { name: 'Music', exact: true }).click()
    await page.getByRole('link', { name: 'New DJ set' }).click()
    await expect(page.getByLabel('Artist name')).toHaveValue('Boukine')
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect(page.getByRole('heading', { name: 'Untitled DJ set' })).toBeVisible()
    id = new URL(page.url()).pathname.split('/').at(-1)!
    expect(id).toMatch(/^[a-f0-9-]{36}$/)
    const publish = page.getByRole('button', { name: 'Publish DJ set', exact: true })
    const save = page.getByRole('button', { name: 'Save changes' })
    const url = page.getByLabel('YouTube video URL', { exact: true })
    const preview = page.getByRole('region', { name: 'Video preview' })
    await expect(publish).toBeDisabled()

    for (const invalid of [
      `javascript:alert(1)`, `https://youtube.com.example.test/watch?v=${video}`,
      `https://youtube.com@example.test/watch?v=${video}`, `https://example.test@youtube.com/watch?v=${video}`,
      `https://www.youtube.com/watch?v=${video}%0A`, `https://youtu.be/invalid`,
      `https://www.youtube.com/watch?v=${video}&v=${duplicate}`, `https://youtube.com:444/watch?v=${video}`,
    ]) {
      await url.fill(invalid)
      await save.click()
      await expect(page.getByRole('alert')).toContainText('supported YouTube video URL')
      await expect(preview).toHaveCount(0)
    }
    for (const valid of [
      `https://youtube.com/watch?v=${video}&t=5&feature=share`,
      `https://youtu.be/${video}?si=ignored`,
      `https://www.youtube.com/embed/${video}?start=2`,
      `https://m.youtube.com/watch?v=${video}`,
      `https://www.youtube-nocookie.com/embed/${video}`,
      `http://m.youtube.com/watch?v=${video}`,
    ]) {
      await url.fill(valid)
      await expect(preview.getByRole('link', { name: 'Watch on YouTube' })).toHaveAttribute('href', `https://www.youtube.com/watch?v=${video}`)
      await expect(preview.locator('iframe')).toHaveCount(0)
    }
    await expect(preview.locator('.music-thumbnail img')).toHaveCount(0)
    expect(embeds).toBe(0)
    await preview.getByRole('button', { name: 'Load video preview' }).click()
    await expect(preview.locator('iframe')).toHaveAttribute('src', `https://www.youtube-nocookie.com/embed/${video}?autoplay=0`)
    await expect(preview.frameLocator('iframe').getByText('Mock player response')).toBeVisible()
    expect(embeds).toBe(1)
    await expect(preview.getByRole('link', { name: 'Watch on YouTube' })).toBeVisible()

    await page.getByLabel('Set title').fill(marker)
    await page.getByLabel('Artist name').fill('Fixture guest artist')
    await page.getByRole('checkbox', { name: 'Feature in Music' }).check()
    await url.fill(`https://youtu.be/${duplicate}`)
    await save.click()
    await expect(page.getByRole('alert')).toContainText('already used by another DJ set')
    await url.fill(`https://youtu.be/${video}?si=discarded`)
    await page.locator('main').getByRole('link', { name: 'Music', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Discard unsaved changes?' })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByLabel('Set title')).toHaveValue(marker)
    await expect(publish).toBeDisabled()
    await save.click()
    await expect(page.getByText('Changes saved.')).toBeVisible()
    await expect(url).toHaveValue(`https://www.youtube.com/watch?v=${video}`)
    expect(sql(`select youtube_video_id || '|' || status || '|' || is_featured from dj_sets where id='${id}';`)).toBe(video + '|draft|true')
    await publish.click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('DJ set published.')).toBeVisible()
    const publishedAt = sql(`select published_at::text from dj_sets where id='${id}';`)

    await page.getByText('Optional set details', { exact: true }).click()
    await page.getByLabel('Recording date').fill('2026-08-10')
    await page.getByLabel('Recording location').fill('Ottawa')
    await page.getByLabel('Music style or genre').fill('House')
    await page.getByLabel('English description').fill('English fixture description')
    await page.getByRole('button', { name: 'French', exact: true }).click()
    await expect(page.getByText('The public page falls back to the English description.')).toBeVisible()
    await page.getByLabel('French description').fill('Description française du test')
    await save.click()
    await expect(page.getByText('Changes saved.')).toBeVisible()
    expect(sql(`select description_en || '|' || description_fr || '|' || recording_location || '|' || genre from dj_sets where id='${id}';`))
      .toBe('English fixture description|Description française du test|Ottawa|House')
    await page.getByRole('button', { name: 'Return to draft' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('DJ set returned to draft.')).toBeVisible()
    await page.getByRole('button', { name: 'Archive DJ set' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('DJ set archived.')).toBeVisible()
    expect(sql(`select published_at::text from dj_sets where id='${id}';`)).toBe(publishedAt)
    await expect(page.getByRole('button', { name: 'Delete DJ set' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Republish DJ set' }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByText('DJ set published.')).toBeVisible()
    expect(sql(`select published_at::text from dj_sets where id='${id}';`)).not.toBe(publishedAt)

    await page.getByLabel('Set title').fill(marker + ' unsaved')
    sql(`update dj_sets set recording_location='Concurrent change' where id='${id}';`)
    await save.click()
    await expect(page.getByRole('alert')).toContainText('changed in another session')
    await expect(page.getByLabel('Set title')).toHaveValue(marker + ' unsaved')
  } finally {
    if (id) sql(`delete from dj_sets where id='${id}';`)
    sql(`delete from dj_sets where id='${existing}';`)
  }
})

test('Music grid filters and orders sets without loading video players', async ({ page }) => {
  test.setTimeout(55_000)
  const ids = Array.from({ length: 3 }, () => randomUUID())
  const videos = Array.from({ length: 3 }, () => randomBytes(8).toString('base64url'))
  const marker = 'Music order ' + ids[0].slice(0, 8)
  const titles = ['one', 'two', 'three'].map(part => marker + ' ' + part)
  await page.route('https://i.ytimg.com/**', route => route.fulfill({ status: 404 }))
  await page.route('https://*.youtube-nocookie.com/**', route => route.abort())
  const external = Number(sql('select count(*) from dj_sets;'))
  sql(`insert into dj_sets(id,title,artist_name,youtube_video_id,status,display_order,is_featured,recording_date)
    values ('${ids[0]}','${titles[0]}','Fixture artist','${videos[0]}','published',10,true,'2026-08-10'),
    ('${ids[1]}','${titles[1]}','Featured guest','${videos[1]}','draft',20,true,null),
    ('${ids[2]}','${titles[2]}','Fixture artist','${videos[2]}','archived',30,false,null);`)
  try {
    await page.goto('/sign-in')
    await login(page, users.editor.email)
    await page.getByRole('link', { name: 'Music', exact: true }).click()
    if (external) {
      // Keep browser fixture writes separate from the user's curated order.
      // pgTAP tests the real ordering transaction with the full snapshot.
      await page.route('**/rest/v1/dj_sets?**', route => {
        const url = new URL(route.request().url())
        if (route.request().method() === 'GET') url.searchParams.set('id', `in.(${ids.join(',')})`)
        return route.continue({ url: url.toString() })
      })
      await page.route('**/rest/v1/rpc/save_dj_set_order', route => {
        const { desired_order: desired } = route.request().postDataJSON() as { desired_order: string[] }
        expect(desired.every(id => ids.includes(id))).toBe(true)
        sql(desired.map((id, index) => `update dj_sets set display_order=${index} where id='${id}';`).join('\n'))
        return route.fulfill({ status: 204 })
      })
    }
    const search = page.getByRole('searchbox', { name: 'Search DJ sets' })
    await search.fill(marker)
    const list = page.getByRole('list', { name: 'DJ sets', exact: true })
    await expect(list.getByRole('link')).toHaveText(titles)
    await expect(list.getByText(/Aug.*10.*2026/)).toBeVisible()
    await page.getByLabel('Featured', { exact: true }).selectOption('yes')
    await expect(list.getByRole('link')).toHaveText(titles.slice(0, 2))
    await page.getByLabel('Status', { exact: true }).selectOption('published')
    await expect(list.getByRole('link')).toHaveText(titles.slice(0, 1))
    await expect(page.locator('iframe')).toHaveCount(0)
    await expect(list.locator('img')).toHaveCount(0)
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.locator('body').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width)
      const box = await list.getByRole('listitem').first().boundingBox()
      expect(box?.width).toBeLessThanOrEqual(336)
      const preview = await list.locator('.music-thumbnail').boundingBox()
      expect(preview!.width / preview!.height).toBeCloseTo(16 / 9, 1)
      if (process.env.BOUPROD_MUSIC_SCREENSHOTS) await page.locator('main').screenshot({ path: `${process.env.BOUPROD_MUSIC_SCREENSHOTS}/music-${width}.png` })
    }
    await page.getByRole('link', { name: 'Arrange DJ sets' }).click()
    const ordered = page.getByRole('list', { name: 'DJ set order' })
    await expect(ordered.getByRole('link')).toHaveText(titles)
    await page.route('**/rest/v1/rpc/save_dj_set_order', route =>
      route.fulfill({ status: 409, json: { code: '40001' } }), { times: 1 })
    const up = page.getByRole('button', { name: `Move ${titles[1]} earlier` })
    await up.click()
    await expect(page.getByRole('alert')).toContainText('changed in another session')
    await expect(ordered.getByRole('link')).toHaveText(titles)
    await up.click()
    await expect(ordered.getByRole('link')).toHaveText([titles[1], titles[0], titles[2]])
    await page.reload()
    await expect(ordered.getByRole('link')).toHaveText([titles[1], titles[0], titles[2]])
    expect(sql(`select status from dj_sets where id='${ids[1]}';`)).toBe('draft')
  } finally {
    sql(`delete from dj_sets where id in (${ids.map(id => "'" + id + "'").join(',')});`)
  }
})
