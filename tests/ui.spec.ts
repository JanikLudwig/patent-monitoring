import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { csv, digest, families, matches, rank, recent } from '../src/shared/catalog.ts'
import { espacenetLink, googleLink, type Feed, type RankedPatent, type Status } from '../src/shared/model.ts'
import { exampleCompany, topics, watches } from '../src/shared/ranking.ts'

// Use the running app and real stored feed. Upstream searches and refreshes are
// intentionally intercepted so this suite never spends the provider's quota.
test.beforeEach(async ({ page }) => {
  await page.route(/\/api\/(search|refresh|terms)$/, route => route.fulfill({ status: 429, json: { error: 'Please wait' } }))
})

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([])
})

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const filter = (page: Page, name: string) => page.getByRole('combobox', { name })
const ids = (page: Page) => page.locator('article .meta a')
const numbers = (rows: RankedPatent[]) => rows.map(p => p.publicationNumber)

async function openFeed(page: Page) {
  const response = page.waitForResponse('**/api/feed')
  await page.goto('/')
  const feed: Feed = await (await response).json()
  await expect(page.getByRole('article').first()).toBeVisible()
  return feed.patents.map(p => rank(p, feed.terms))
}

async function inspectCSV(page: Page, view: string, rows: RankedPatent[]) {
  const pending = page.waitForEvent('download')
  await button(page, 'Export CSV').click()
  const download = await pending
  expect(download.suggestedFilename()).toMatch(new RegExp('^patents-' + view + '-[0-9-]+[.]csv$'))
  const text = await readFile(await download.path(), 'utf8')
  expect(text).toEqual(csv(rows))
  expect(text.split('\r\n')).toHaveLength(rows.length + 1)
  for (const p of rows) expect(text).toContain(googleLink(p.publicationNumber))
}

test('all pages, scores, publication details, source links, full feed CSV and coverage dialog', async ({ page }) => {
  test.setTimeout(600_000) // walks every page of the full stored feed
  const rows = families(await openFeed(page), false)
  expect(rows.length).toBeGreaterThan(8)
  await expect(button(page, 'Previous')).toBeDisabled()
  const all: string[] = []
  for (let i = 0; i < rows.length; i += 8) {
    if (i) await button(page, 'Next').click()
    await expect(ids(page)).toHaveText(numbers(rows.slice(i, i + 8)))
    all.push(...(await ids(page).allTextContents()).map(s => s.trim()))
  }
  expect(all).toEqual(numbers(rows))
  await expect(button(page, 'Next')).toBeDisabled()
  await inspectCSV(page, 'feed', rows)
  await openFeed(page)
  await expect(button(page, 'Previous')).toBeDisabled()

  const [first] = rows
  const row = page.getByRole('article').first()
  await expect(row.locator('.rating')).toHaveText(String(first.score))
  await expect(row.locator('time')).toHaveAttribute('datetime', first.publicationDate)
  await expect(row.locator('.owner')).toHaveText(first.assignee)
  await expect(row.locator('.why')).toContainText(first.why)
  await button(page, 'Expand ' + first.publicationNumber).click()
  await expect(row.locator('.abstract')).toHaveText(first.abstract)
  if (/^\d+$/.test(first.familyId)) await expect(row.locator('.detail')).toContainText('Family ' + first.familyId)
  await expect(row.getByRole('link')).toHaveCount(3)
  const links = await row.getByRole('link').all()
  for (const [i, link] of links.entries()) {
    await expect(link).toHaveAttribute('href', i < 2 ? googleLink(first.publicationNumber) : espacenetLink(first.publicationNumber))
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', /noreferrer/)
  }
  await button(page, 'Collapse ' + first.publicationNumber).click()
  const title = row.getByRole('button', { name: first.title })
  await expect(title).toHaveAttribute('aria-expanded', 'false')
  await title.click()
  await expect(title).toHaveAttribute('aria-expanded', 'true')

  await button(page, 'Sources & limits').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('EPO Open Patent Services')
  await expect(dialog).toContainText('EPO_OPS_KEY')
  await expect(dialog).toContainText('EPO_OPS_SECRET')
  await expect(dialog.getByRole('listitem')).toHaveCount(7)
  await expect(dialog.getByRole('link')).toHaveAttribute('href', 'https://developers.epo.org/user/register')
  await button(page, 'Close').click()
  await expect(dialog).toBeHidden()
  await button(page, 'Sources & coverage').click()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('topic and assignee filters, sorting, empty selection, own view and home navigation', async ({ page }) => {
  const records = await openFeed(page)
  const topic = filter(page, 'All topics')
  const owner = filter(page, 'All assignees')
  for (const { id } of topics) {
    await topic.selectOption(id)
    await expect(ids(page)).toHaveText(numbers(families(records.filter(p => p.topics.includes(id)), false).slice(0, 8)))
  }
  await button(page, 'Clear filters').click()
  for (const { id } of watches) {
    await owner.selectOption(id)
    await expect(ids(page)).toHaveText(numbers(families(records.filter(p => p.watches.includes(id)), false).slice(0, 8)))
  }
  const other = records.find(p => !p.watches.length)!
  await owner.selectOption('org-' + other.assignee)
  await expect(page.locator('article .owner').first()).toHaveText(other.assignee)
  const absent = topics.find(t => !records.some(p => p.assignee === other.assignee && p.topics.includes(t.id)))!
  await topic.selectOption(absent.id)
  await expect(page.getByText('No matching publications')).toBeVisible()
  await expect(button(page, 'Export CSV')).toBeDisabled()
  await button(page, 'Clear selection').click()
  await filter(page, 'Sort by').selectOption('new')
  await expect(ids(page)).toHaveText(numbers(families(records, true).slice(0, 8)))
  await filter(page, 'Sort by').selectOption('')
  await expect(ids(page)).toHaveText(numbers(families(records, false).slice(0, 8)))

  await page.getByRole('link', { name: 'Example filings' }).click()
  const own = families(records.filter(p => p.watches.includes(exampleCompany)), false)
  expect(own.length).toBeGreaterThan(0)
  await expect(ids(page)).toHaveText(numbers(own.slice(0, 8)))
  await expect(owner).toHaveCount(0)
  await inspectCSV(page, 'own', own)
  const status: Status = await (await page.request.get('/api/status')).json()
  await page.route('**/api/refresh', route => route.fulfill({ json: {
    state: 'cooldown', status: { ...status, source: { ...status.source, retryAt: Date.now() + 120_000 } },
  } }), { times: 1 })
  const pending = page.waitForRequest('**/api/refresh')
  await button(page, 'Refresh').click()
  expect((await pending).postDataJSON()).toEqual({})
  await expect(page.getByRole('status')).toContainText('EPO asked this server to pause. The saved feed is unchanged. Next attempt after')
  await expect(ids(page)).toHaveText(numbers(own.slice(0, 8)))
  await page.getByRole('link', { name: 'Patent monitor', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Patent feed' })).toHaveAttribute('aria-current', 'page')
})

test('14/30/90-day digest, downloaded CSV, real clipboard, legacy copy and manual copy fallback', async ({ page }) => {
  const records = await openFeed(page)
  // Keep the real stored publications in range even months after the last check.
  const date = new Date(families(records, true)[0].publicationDate)
  await page.clock.setFixedTime(date)
  await page.bringToFront()
  await page.getByRole('link', { name: 'Digest' }).click()
  for (const days of [14, 90, 30]) {
    const period = button(page, days + ' days')
    await period.click()
    await expect(period).toHaveAttribute('aria-pressed', 'true')
    const rows = families(records.filter(p => recent(p, days, date)), false)
    await expect(ids(page)).toHaveText(numbers(rows.slice(0, 8)))
    await inspectCSV(page, 'digest', rows)
    const expected = digest(rows, days, date)
    if (days === 90) {
      await page.evaluate(async () => {
        await navigator.clipboard.writeText('pending')
        navigator.clipboard.writeText = async () => { throw new DOMException('Denied', 'NotAllowedError') }
      })
    }
    if (days === 30) await page.evaluate(() => { document.execCommand = () => false })
    await button(page, 'Copy digest').click()
    if (days !== 30) {
      await expect(button(page, 'Copied')).toBeVisible()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected)
      await expect(page.locator('textarea')).toHaveCount(0)
    } else {
      const field = page.getByRole('textbox', { name: 'Digest for email' })
      await expect(field).toHaveValue(expected)
      await expect(field).toBeFocused()
      expect(await field.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(expected)
      await button(page, 'Close').click()
      await expect(field).toBeHidden()
    }
  }
  await page.clock.setFixedTime(new Date(date.getTime() + 91 * 86_400_000))
  await button(page, '14 days').click()
  await expect(page.getByText('No matching publications')).toBeVisible()
  await expect(button(page, 'Copy digest')).toBeDisabled()
  await expect(button(page, 'Export CSV')).toBeDisabled()
})

test('rate limits and source pauses keep the feed and show saved matches', async ({ page }) => {
  const records = await openFeed(page)
  const before = await page.locator('.rows').innerText()
  await button(page, 'Refresh').click()
  await expect(page.getByRole('status')).toContainText('The feed is unchanged')
  expect(await page.locator('.rows').innerText()).toBe(before)

  await page.keyboard.press('/')
  const field = page.getByRole('textbox', { name: 'Search patents' })
  await expect(field).toBeFocused()
  await field.fill('phage')
  const phage = records.filter(p => matches(p, 'phage'))
  await page.route('**/api/search', route => route.fulfill({ json: {
    state: 'saved', reason: 'cooldown', error: '', retryAt: Date.now() + 120_000, checkedAt: 0, live: 0, total: 0, patents: phage,
  } }), { times: 1 })
  await button(page, 'Submit search').click()
  await expect(page.getByRole('status')).toContainText(`EPO asked this server to pause. Showing ${phage.length} saved matches.`)
  await expect(page.locator('.term')).toContainText('phage')
  await expect(ids(page)).toHaveText(numbers(families(phage, false).slice(0, 8)))
  const tailocin = records.filter(p => matches(p, 'tailocin'))
  await field.fill('tailocin')
  await field.press('Enter')
  await expect(page.getByRole('status')).toContainText(`Please wait a minute before searching again. Showing ${tailocin.length} saved`)
  await expect(ids(page)).toHaveText(numbers(families(tailocin, false).slice(0, 8)))
  // Tracking a term that is too broad changes nothing and says why.
  const status: Status = await (await page.request.get('/api/status')).json()
  await page.route('**/api/terms', route => route.fulfill({ json: {
    state: 'broad', term: 'tailocin', total: 4210, error: '', status,
  } }), { times: 1 })
  await button(page, 'Track in feed').click()
  await expect(page.getByRole('status')).toContainText('“tailocin” matches 4,210 publications from the past year. Use a more specific term.')
  await expect(page.locator('.chip')).toHaveCount(0)
  await expect(page.locator('.tracked .hint')).toContainText('Track in feed')
  await button(page, 'Clear search').click()
  expect(await page.locator('.rows').innerText()).toBe(before)
  await field.fill('another query')
  await field.press('Escape')
  await expect(field).toHaveValue('')
})

test.describe('mobile', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  test('navigation, expanded publications, disclosure and digest fit narrow screens', async ({ page }) => {
    const records = await openFeed(page)
    await page.clock.setFixedTime(new Date(families(records, true)[0].publicationDate))
    const fits = async () => {
      await page.evaluate(() => document.fonts.ready)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
    }
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await fits()
      await page.getByRole('button', { name: /^Expand / }).first().tap()
      await expect(page.locator('.detail')).toBeVisible()
      await fits()
      await button(page, 'Sources & limits').tap()
      await expect(page.getByRole('dialog')).toBeVisible()
      await fits()
      await button(page, 'Close').tap()
      for (const name of ['Example filings', 'Digest', 'Patent feed']) {
        const nav = page.getByRole('link', { name })
        await nav.tap()
        await expect(nav).toHaveAttribute('aria-current', 'page')
        await expect(page.getByRole('article').first()).toBeVisible()
        await fits()
      }
    }
  })
})

test('current UTC digest windows and local clipboard read-back', async ({page}) => {
  const records = await openFeed(page)
  await page.bringToFront()
  await page.getByRole('link',{name:'Digest'}).click()
  for (const n of [14,30,90]) {
    const selected = families(records.filter(p => recent(p,n)),false)
    await button(page,n + ' days').click()
    await expect(ids(page)).toHaveText(numbers(selected.slice(0,8)))
    console.log(n + ' days',selected.length,'families')
    if (!selected.length) {
      await expect(button(page,'Copy digest')).toBeDisabled()
      continue
    }
    await button(page,'Copy digest').click()
    const content = await page.evaluate(()=>navigator.clipboard.readText())
    expect(content).toEqual(digest(selected,n))
    console.log('Clipboard verified',content.length,'characters')
  }
})
