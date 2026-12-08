import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import type { Database } from '../src/lib/database.types'

const root = fileURLToPath(new URL('../..', import.meta.url))
const api = 'http://127.0.0.1:55321'
const adminOrigin = 'http://127.0.0.1:5174'
const mail = 'http://127.0.0.1:55324'
const marker = 'teamfixture' + randomBytes(6).toString('hex')
const email = (name: string) => `${name}-${marker}@example.test`
const password = () => randomBytes(24).toString('base64url')
const accounts = [
  { name: 'admin', role: 'administrator', active: true, secret: password(), id: '', jwt: '' },
  { name: 'editor', role: 'editor', active: true, secret: password(), id: '', jwt: '' },
  { name: 'guest', role: null, active: false, secret: password(), id: '', jwt: '' },
  { name: 'inactive', role: 'administrator', active: false, secret: password(), id: '', jwt: '' },
]
const [admin, editor, guest, inactive] = accounts
let key: string

function sql(statement: string) {
  return execFileSync('docker', ['exec', '-i', '-u', 'postgres', 'supabase_db_bouprod', 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'], {
    input: statement, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  }).trim()
}
function client(apiKey: string) {
  return createClient<Database>(api, apiKey, { auth: { persistSession: false, autoRefreshToken: false } })
}
async function invite(address: string, role: string, jwt?: string) {
  const response = await fetch(api + '/functions/v1/team-invite', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(jwt ? { Authorization: 'Bearer ' + jwt } : {}) },
    body: JSON.stringify({ email: address, role }), signal: AbortSignal.timeout(20_000),
  })
  return { status: response.status, code: (await response.json()).code }
}
async function fillPassword(page: Page, label: string, secret: string) {
  await page.getByLabel(label, { exact: true }).evaluate((element, value) => {
    ;(element as HTMLInputElement).value = value
  }, secret)
}
async function signIn(page: Page, name: string, secret: string) {
  await page.goto('/sign-in')
  await page.getByLabel('Email address').fill(email(name))
  await fillPassword(page, 'Password', secret)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}
async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/sign-in$/)
}
async function syntheticTeam(page: Page) {
  await page.route('**/rest/v1/rpc/list_team_members', async route => {
    const response = await route.fetch()
    if (!response.ok()) return route.fulfill({ response })
    const rows = await response.json() as { email?: string }[]
    return route.fulfill({ response, json: rows.filter(row => row.email?.includes(marker)) })
  })
}
async function mailFor(address: string) {
  const response = await fetch(mail + '/api/v1/search?query=' + encodeURIComponent('to:' + address), { signal: AbortSignal.timeout(4000) })
  if (!response.ok) throw new Error('Mailpit search failed')
  return (await response.json()).messages as { ID: string; Subject: string }[] | null ?? []
}
async function accountMail(address: string, subject: string) {
  await expect.poll(async () => (await mailFor(address)).some(message => message.Subject === subject)).toBe(true)
  const row = (await mailFor(address)).find(message => message.Subject === subject)!
  const response = await fetch(mail + '/api/v1/message/' + encodeURIComponent(row.ID), { signal: AbortSignal.timeout(4000) })
  if (!response.ok) throw new Error('Could not read the synthetic Auth email')
  const data = await response.json() as { HTML: string }
  const url = data.HTML.match(/href="([^"]+)"/)?.[1]
  return url ? new URL(url) : null
}
async function openAuthLink(page: Page, link: URL | null, path: string) {
  if (!link || link.origin !== adminOrigin || link.pathname !== path || !/^#token_hash=[a-f0-9]{56}(?:[a-f0-9]{8})?$/i.test(link.hash)) {
    throw new Error(`The captured link did not match the approved origin or path, or its token format differed (origin match: ${link?.origin === adminOrigin}, path match: ${link?.pathname === path}, fragment length: ${link?.hash.length ?? 0}).`)
  }
  await page.addInitScript(({ path, fragment }) => {
    if (location.pathname === path && !sessionStorage.getItem('fixture-link')) {
      sessionStorage.setItem('fixture-link', 'used')
      history.replaceState(history.state, '', path + fragment)
    }
  }, { path, fragment: link.hash })
  await page.goto(path)
  await page.getByRole('button', { name: 'Continue securely' }).click()
  await expect(page).toHaveURL(adminOrigin + path)
}

test.beforeAll(async () => {
  const binding = execFileSync('docker', ['port', 'supabase_db_bouprod', '5432/tcp'], { encoding: 'utf8' }).trim()
  const status = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  if (binding !== '127.0.0.1:55322' || status.API_URL !== api) throw new Error('Expected the local BOUPROD stack')
  key = status.PUBLISHABLE_KEY
  const privileged = client(status.SERVICE_ROLE_KEY)
  for (const account of accounts) {
    const result = await privileged.auth.admin.createUser({ email: email(account.name), password: account.secret, email_confirm: true,
      user_metadata: { full_name: `Fixture ${account.name}` } })
    if (!result.data.user || result.error || !/^[\da-f-]{36}$/.test(result.data.user.id)) throw new Error('Could not provision a synthetic account')
    account.id = result.data.user.id
    if (account.role) sql(`insert into team_members(user_id, role, is_active) values ('${account.id}','${account.role}',${account.active});`)
    const signIn = await client(key).auth.signInWithPassword({ email: email(account.name), password: account.secret })
    if (!signIn.data.session) throw new Error('Synthetic sign-in failed')
    account.jwt = signIn.data.session.access_token
  }
})

test.afterAll(async () => {
  sql(`delete from private.team_invite_requests where email like '%-${marker}@example.test';
    delete from auth.users where email like '%-${marker}@example.test';`)
  const addresses = [...accounts.map(account => email(account.name)), email('invite'), email('admin-invite')]
  const ids = (await Promise.all(addresses.map(mailFor))).flat().map(message => message.ID)
  if (ids.length) {
    const result = await fetch(mail + '/api/v1/messages', { method: 'DELETE', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ IDs: ids }), signal: AbortSignal.timeout(4000) })
    if (!result.ok) throw new Error('Could not remove synthetic Auth email')
  }
})

test('Team and the invite endpoint reject editors, inactive administrators and non-members', async ({ page }) => {
  expect((await invite(email('invite'), 'administrator')).status).toBe(403)
  for (const account of [editor, guest, inactive]) {
    expect((await invite(email('invite'), 'administrator', account.jwt)).status).toBe(403)
    await signIn(page, account.name, account.secret)
    if (account === editor) {
      await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
      await page.goto('/team')
      await expect(page.getByRole('heading', { name: 'Administrator access required' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Team', exact: true })).toHaveCount(0)
      await signOut(page)
    } else {
      await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
      await page.getByRole('button', { name: 'Sign out', exact: true }).click()
      await expect(page).toHaveURL(/\/sign-in$/)
    }
  }
})

test('A local invitation assigns the approved role, handles duplicates and allows password setup', async ({ page, browser }) => {
  test.setTimeout(55_000)
  await syntheticTeam(page)
  await signIn(page, admin.name, admin.secret)
  await page.getByRole('link', { name: 'Team', exact: true }).click()
  const role = page.getByLabel('Role', { exact: true })
  await expect(role).toHaveValue('editor')
  await page.getByLabel('Email address').fill(email('invite'))
  await page.getByRole('button', { name: 'Send invitation' }).click()
  await expect(page.getByText('Invitation sent.', { exact: true })).toBeVisible()
  await expect(page.getByText('Invitation pending', { exact: true })).toBeVisible()
  if (process.env.BOUPROD_REVIEW_SCREENSHOTS) {
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.locator('body').evaluate(body => body.scrollWidth)).toBeLessThanOrEqual(width)
      await page.locator('main').screenshot({ path: `${process.env.BOUPROD_REVIEW_SCREENSHOTS}/review-team-${width}.png` })
    }
    await page.setViewportSize({ width: 1280, height: 900 })
  }
  expect(await invite(email('invite'), 'administrator', admin.jwt)).toEqual({ status: 409, code: 'already_member' })
  expect(await invite(email('guest'), 'administrator', admin.jwt)).toEqual({ status: 409, code: 'existing_account' })
  expect(await invite(email('invite'), 'unrecognized', admin.jwt)).toEqual({ status: 400, code: 'invalid_invitation' })
  expect(sql(`select count(*) from team_members where user_id='${guest.id}';`)).toBe('0')

  const link = await accountMail(email('invite'), 'BOUPROD Administration invitation')
  expect((await mailFor(email('invite'))).length).toBe(1)
  const context = await browser.newContext()
  try {
    const invited = await context.newPage()
    const secret = password()
    await openAuthLink(invited, link, '/auth/invite')
    await fillPassword(invited, 'New password', secret)
    await fillPassword(invited, 'Confirm new password', secret)
    await invited.getByRole('button', { name: 'Save password' }).click()
    await expect(invited.getByText('Password saved. Sign in with your BOUPROD account.')).toBeVisible()
    await signIn(invited, 'invite', secret)
    await expect(invited.getByRole('heading', { name: 'Overview' })).toBeVisible()
    await expect(invited.getByRole('link', { name: 'Team', exact: true })).toHaveCount(0)
    expect(sql(`select m.role from team_members m join auth.users u on u.id=m.user_id where u.email='${email('invite')}';`)).toBe('editor')
  } finally { await context.close() }

  const simultaneous = await Promise.all([
    invite(email('admin-invite'), 'administrator', admin.jwt),
    invite(email('admin-invite'), 'administrator', admin.jwt),
  ])
  expect(simultaneous.map(response => response.status).sort()).toEqual([200, 409])
  expect((await mailFor(email('admin-invite'))).length).toBe(1)
  expect(sql(`select m.role from team_members m join auth.users u on u.id=m.user_id where u.email='${email('admin-invite')}';`)).toBe('administrator')
})

test('Membership controls revalidate live roles and revoke active sessions', async ({ page, browser }) => {
  test.setTimeout(45_000)
  const context = await browser.newContext()
  try {
    const teammate = await context.newPage()
    await signIn(teammate, editor.name, editor.secret)
    await expect(teammate.getByRole('heading', { name: 'Overview' })).toBeVisible()
    await syntheticTeam(page)
    await signIn(page, admin.name, admin.secret)
    await page.getByRole('link', { name: 'Team', exact: true }).click()
    const button = page.getByRole('button', { name: `Manage ${email(editor.name)}` })
    await button.click()
    await page.getByRole('dialog').getByLabel('Role', { exact: true }).selectOption('administrator')
    await page.getByRole('button', { name: 'Save membership' }).click()
    await expect(page.getByText('Membership updated.')).toBeVisible()
    await teammate.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(teammate.getByRole('link', { name: 'Team', exact: true })).toBeVisible()
    await button.click()
    await page.getByRole('dialog').getByLabel('Access').selectOption('inactive')
    await page.getByRole('button', { name: 'Save membership' }).click()
    await expect(page.getByText('Membership updated.')).toBeVisible()
    await teammate.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(teammate.getByRole('heading', { name: 'Access denied' })).toBeVisible()
    await button.click()
    await page.getByRole('dialog').getByLabel('Role', { exact: true }).selectOption('editor')
    await page.getByRole('dialog').getByLabel('Access').selectOption('active')
    await page.getByRole('button', { name: 'Save membership' }).click()
    await expect(page.getByText('Membership updated.')).toBeVisible()
    await teammate.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(teammate.getByRole('heading', { name: 'Overview' })).toBeVisible()
    await expect(teammate.getByRole('link', { name: 'Team', exact: true })).toHaveCount(0)
  } finally {
    sql(`update team_members set role='editor',is_active=true where user_id='${editor.id}';`)
    await context.close()
  }
})

test('Account password changes and recovery use Auth with fixed redirect destinations', async ({ page, browser }) => {
  test.setTimeout(60_000)
  const account = client(key)
  const previous = editor.secret
  await account.auth.signInWithPassword({ email: email(editor.name), password: previous })
  expect((await account.auth.updateUser({ password: password() })).error).toBeTruthy()
  await signIn(page, editor.name, editor.secret)
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('menuitem', { name: 'Account', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible()
  expect(await page.getByText(email(editor.name) + ' · Editor').isVisible()).toBe(true)
  const next = password()
  await fillPassword(page, 'Current password', editor.secret)
  await fillPassword(page, 'New password', next)
  await fillPassword(page, 'Confirm new password', next)
  await page.getByRole('button', { name: 'Save password' }).click()
  await expect(page.getByText('Password updated.')).toBeVisible()
  editor.secret = next
  await signOut(page)
  await signIn(page, editor.name, next)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await signOut(page)

  const bad = await account.auth.resetPasswordForEmail(email(guest.name), { redirectTo: 'https://unapproved.example.test/account' })
  if (!bad.error) {
    const unsafe = await accountMail(email(guest.name), 'Reset your BOUPROD password')
    expect(unsafe?.origin).toBe(adminOrigin)
  }
  await page.getByRole('link', { name: 'Forgot your password?' }).click()
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible()
  await page.getByLabel('Email address').fill(email(editor.name))
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByText('If a BOUPROD account exists', { exact: false })).toBeVisible()
  const reset = await accountMail(email(editor.name), 'Reset your BOUPROD password')
  const recovery = await browser.newContext()
  try {
    const tab = await recovery.newPage()
    await openAuthLink(tab, reset, '/auth/recovery')
    const recovered = password()
    await fillPassword(tab, 'New password', recovered)
    await fillPassword(tab, 'Confirm new password', recovered)
    await tab.getByRole('button', { name: 'Save password' }).click()
    await expect(tab.getByText('Password saved. Sign in with your BOUPROD account.')).toBeVisible()
    editor.secret = recovered
    await signIn(tab, editor.name, recovered)
    await expect(tab.getByRole('heading', { name: 'Overview' })).toBeVisible()
  } finally { await recovery.close() }
})
