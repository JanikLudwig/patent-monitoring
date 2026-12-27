import { expect, test } from '@playwright/test'
import type { SearchResult, Status } from '../src/shared/model.ts'

// Real EPO OPS traffic through the browser controls. Spends well under 5 MB of the weekly quota.
test('live EPO search, publication lookup and refresh through the browser controls', async ({ page }) => {
  test.skip(process.env.LIVE !== '1', 'Opt in with LIVE=1 against a server that has EPO credentials.')
  test.setTimeout(300_000)
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/')
  await expect(page.locator('article').first()).toBeVisible()
  const notice = page.getByRole('status')
  const input = page.getByLabel('Search patents')

  for (const term of ['phage', 'tailocin']) {
    await input.fill(term)
    const response = page.waitForResponse(r => r.url().endsWith('/api/search'), { timeout: 120_000 })
    await page.getByRole('button', { name: 'Submit search' }).click()
    const result = await (await response).json() as SearchResult
    console.log(term, result.state, result.live, 'families from EPO,', result.patents.length, 'shown;',
      result.patents.slice(0, 5).map(p => `${p.publicationNumber} ${p.publicationDate} ${p.assignee}`).join(' | '))
    expect(['live', 'cached']).toContain(result.state)
    expect(result.live).toBeGreaterThan(0)
    expect(result.patents.some(p => (p.title + ' ' + p.abstract).toLowerCase().includes(term))).toBeTruthy()
    await expect(notice).toContainText(result.state === 'live' ? 'EPO searched' : 'Same search ran')
    await expect(page.locator('.term')).toContainText(term)
    await expect(page.locator('article').first()).toBeVisible()
    await page.getByRole('button', { name: 'Clear search' }).click()
  }

  await input.fill('WO2015116531A1')
  await page.getByRole('button', { name: 'Submit search' }).click()
  await expect(page.locator('article')).toHaveCount(1)
  await expect(page.locator('.owner')).toHaveText('Synphagen LLC')
  await expect(page.locator('.meta time')).toHaveText('6 Aug 2015')
  await page.getByRole('button', { name: 'Clear search' }).click()

  // Track a narrow term from a live search, see it in the feed, then remove it again.
  await input.fill('ribosome display')
  await page.getByRole('button', { name: 'Submit search' }).click()
  const track = page.getByRole('button', { name: 'Track in feed' })
  await expect(track).toBeVisible({ timeout: 120_000 })
  await track.click()
  await expect(notice).toContainText('Tracking “ribosome display” on every refresh', { timeout: 240_000 })
  console.log('track', await notice.innerText())
  await expect(page.locator('.chip')).toHaveText('ribosome display')
  await page.getByRole('button', { name: 'Clear search' }).click()
  await page.getByRole('combobox', { name: 'All topics' }).selectOption('tracked')
  await expect(page.locator('article').first()).toBeVisible()
  await expect(page.locator('article').first()).toContainText(/ribosom/i)
  await page.getByRole('combobox', { name: 'All topics' }).selectOption('')
  await page.getByRole('button', { name: 'Stop tracking ribosome display' }).click()
  await expect(page.locator('.chip')).toHaveCount(0)
  await expect(notice).toContainText('Stopped tracking “ribosome display”')

  const before: Status = await (await page.request.get('/api/status')).json()
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(notice).toContainText(/EPO checked|Checked against EPO at/, { timeout: 240_000 })
  const after: Status = await (await page.request.get('/api/status')).json()
  console.log('refresh', await notice.innerText(), '| checked', new Date(after.checkedAt).toISOString(), '| families', before.count, '->', after.count)
  expect(after.job?.state).toBe('done')
  expect(after.checkedAt).toBeGreaterThan(0)
  expect(after.count).toBeGreaterThanOrEqual(before.count)
  await expect(page.locator('.status')).toContainText('Checked')

  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(notice).toContainText('EPO publishes weekly, so the feed is current')
  expect(errors).toEqual([])
})
