import { expect, test } from '@playwright/test'

test('pismo z aplikacji ma polskie litery', async ({ page }) => {
  const elsewhere: string[] = []
  page.on('request', (request) => {
    if (!request.url().startsWith('http://localhost:')) elsewhere.push(request.url())
  })
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Rozrzut' })).toBeVisible()
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready
    return [...document.fonts].filter((font) => font.status === 'loaded').map((font) => `${font.family} ${font.unicodeRange}`)
  })
  // Litery ą, ę, ł i ś są w osobnym pliku latin-ext, który zaczyna się od U+0100.
  for (const family of ['Sofia Sans Extra Condensed Variable', 'Sofia Sans Semi Condensed Variable']) {
    expect(loaded.filter((name) => name.replaceAll('"', '').startsWith(family)), family).not.toHaveLength(0)
  }
  expect(loaded.some((name) => name.includes('Semi Condensed') && /U\+0*100-/i.test(name))).toBe(true)
  expect(elsewhere).toEqual([])
})
