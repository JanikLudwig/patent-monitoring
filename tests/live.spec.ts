import { test, expect } from '@playwright/test'
import type { Update } from '../src/shared/model.ts'

test('fresh Google Patents checks through browser controls', async ({page}) => {
  test.skip(process.env.LIVE !== '1', 'Opt in with LIVE=1 and an empty test database.')
  test.setTimeout(240000)
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/')
  const count = page.locator('.results b')
  await expect(page.locator('article').first()).toBeVisible()
  const before = await count.innerText()
  const feed = page.locator('.status')
  const earlier = await feed.innerText()
  const refresh = page.getByRole('button',{name:'Refresh'})
  async function check(path:string, action:()=>Promise<void>, expected:'fresh'|'cached') {
    const response = page.waitForResponse(r=>r.url().endsWith('/api/'+path), {timeout:48000})
    await action()
    const result = await (await response).json() as Update
    console.log(path, result.scope, result.state, result.checkedAt && new Date(result.checkedAt).toISOString(),
      result.added, 'added', result.patents.length, 'results', result.patents.slice(0,5).map(p=>p.publicationNumber))
    expect(result.state).toBe(expected)
    await expect(refresh).toBeEnabled()
    return result
  }
  for (const term of ['phage','tailocin','cell-free','WO2015116531A1']) {
    await page.waitForTimeout(6000)
    const input = page.getByLabel('Search patents')
    await input.fill(term)
    const data = await check('search',()=>page.getByRole('button',{name:'Submit search'}).click(),'fresh')
    expect(data.patents.length).toBeGreaterThan(0)
    await expect(page.locator('.term')).toContainText(term)
    await expect(page.locator('article').first()).toBeVisible()
    if (term === 'WO2015116531A1') {
      await expect(page.locator('.owner')).toHaveText('Synphagen LLC')
      await expect(page.locator('.meta time')).toHaveText('6 Aug 2015')
    } else {
      expect(data.patents.some(p => (p.title+' '+p.abstract).toLowerCase().includes(term))).toBeTruthy()
    }
    await check('search',()=>input.press('Enter'),'cached')
    await page.getByRole('button',{name:'Clear search'}).click()
  }
  await page.waitForTimeout(6000)
  await check('refresh',()=>refresh.click(),'fresh')
  console.log('Feed',before,'→',await count.innerText(), earlier,'→',await feed.innerText())
  await check('refresh',()=>refresh.click(),'cached')
  expect(errors).toEqual([])
})
