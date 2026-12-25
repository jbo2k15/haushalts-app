import { test, expect } from '@playwright/test'
import { attachErrorCollector, login, openAdminSection, showWeatherAsConfigured } from './helpers.js'

// WEATHER_LAT/WEATHER_LON sind im E2E-Backend nicht gesetzt, daher zeigt die
// Karte deterministisch den "nicht konfiguriert"-Zustand - das reicht, um die
// Verdrahtung (Admin -> GET /api/weather/status -> Anzeige) abzudecken, ohne
// echte Open-Meteo-Aufrufe zu benötigen.
test('admin sees the weather status card in its "not configured" state', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)
  await openAdminSection(page, 'anbindungen', 'wetter')

  await expect(page.getByText('Nicht konfiguriert', { exact: false })).toBeVisible()

  expect(errors).toEqual([])
})

test('ohne Standort gibt es kein Feld für die Regenschwelle', async ({ page }) => {
  await login(page)
  await openAdminSection(page, 'anbindungen', 'wetter')
  await expect(page.getByText('Nicht konfiguriert', { exact: false })).toBeVisible()
  await expect(page.locator('[data-testid="weather-threshold-form"]')).toHaveCount(0)
})

test('Admin stellt die Regenschwelle ein, und sie bleibt nach dem Neuladen erhalten', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await showWeatherAsConfigured(page)
  await login(page)
  await openAdminSection(page, 'anbindungen', 'wetter')

  const input = page.getByLabel('Aufgaben entfallen ab')
  await expect(input).not.toHaveValue('')
  await input.fill('7,5')
  const saved = page.waitForResponse(r => r.url().includes('/weather/threshold') && r.request().method() === 'PUT')
  await page.locator('[data-testid="weather-threshold-save"]').click()
  expect((await saved).status()).toBe(200)
  await expect(page.locator('[data-testid="weather-threshold-save"]')).toHaveText('Gespeichert ✓')
  await expect(page.getByRole('status').filter({ hasText: 'Gespeichert: Aufgaben entfallen ab 7,5 mm Regen.' })).toHaveCount(1)

  await page.reload()
  await openAdminSection(page, 'anbindungen', 'wetter')
  await expect(page.getByLabel('Aufgaben entfallen ab')).toHaveValue('7,5')

  // Punkt statt Komma und eine ganze Zahl gehen genauso; angezeigt wird deutsch.
  await page.getByLabel('Aufgaben entfallen ab').fill('5.0')
  await page.getByLabel('Aufgaben entfallen ab').press('Enter')
  await expect(page.getByLabel('Aufgaben entfallen ab')).toHaveValue('5')

  expect(errors).toEqual([])
})

test('Regenschwelle: unbrauchbare Eingaben werden mit einem Hinweis abgelehnt und nicht gesendet', async ({ page }) => {
  await showWeatherAsConfigured(page)
  await login(page)
  await openAdminSection(page, 'anbindungen', 'wetter')

  let sent = 0
  page.on('request', r => { if (r.url().includes('/weather/threshold')) sent++ })
  const input = page.getByLabel('Aufgaben entfallen ab')
  const error = page.locator('[data-testid="weather-threshold-error"]')
  await expect(input).not.toHaveValue('')
  const before = await input.inputValue()

  for (const [value, message] of [
    ['', 'Bitte eine Zahl eingeben, zum Beispiel 5 oder 7,5.'],
    ['viel', 'Bitte eine Zahl eingeben, zum Beispiel 5 oder 7,5.'],
    ['-3', 'Bitte eine Zahl eingeben, zum Beispiel 5 oder 7,5.'],
    ['0', 'Die Regenmenge muss zwischen 0,5 und 50 mm liegen.'],
    ['80', 'Die Regenmenge muss zwischen 0,5 und 50 mm liegen.'],
  ]) {
    await input.fill(value)
    await page.locator('[data-testid="weather-threshold-save"]').click()
    await expect(error).toHaveText(message)
    await expect(input).toHaveAttribute('aria-invalid', 'true')
  }
  expect(sent).toBe(0)

  // "Aktualisieren" holt nur den Messwert neu; die angefangene Eingabe bleibt.
  const reloaded = page.waitForResponse(r => r.url().includes('/weather/status'))
  await page.getByRole('button', { name: 'Aktualisieren' }).click()
  await reloaded
  await expect(input).toHaveValue('80')

  await page.reload()
  await openAdminSection(page, 'anbindungen', 'wetter')
  await expect(page.getByLabel('Aufgaben entfallen ab')).toHaveValue(before)
})
