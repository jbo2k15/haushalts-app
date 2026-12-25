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

  // Die Meldung verschwindet, sobald korrigiert wird, nicht erst beim Speichern.
  await input.fill('8')
  await expect(error).toHaveCount(0)
  await expect(input).not.toHaveAttribute('aria-invalid', 'true')
  await input.fill('80')

  // "Aktualisieren" holt nur den Messwert neu; die angefangene Eingabe bleibt.
  const reloaded = page.waitForResponse(r => r.url().includes('/weather/status'))
  await page.getByRole('button', { name: 'Aktualisieren' }).click()
  await reloaded
  await expect(input).toHaveValue('80')

  await page.reload()
  await openAdminSection(page, 'anbindungen', 'wetter')
  await expect(page.getByLabel('Aufgaben entfallen ab')).toHaveValue(before)
})


test('Regenschwelle: Nach dem Speichern per Tastatur bleibt der Fokus auf dem Knopf', async ({ page }) => {
  await showWeatherAsConfigured(page)
  await login(page)
  await openAdminSection(page, 'anbindungen', 'wetter')
  const input = page.getByLabel('Aufgaben entfallen ab')
  await expect(input).not.toHaveValue('')
  await input.fill('6')
  const button = page.locator('[data-testid="weather-threshold-save"]')
  await button.focus()
  const saved = page.waitForResponse(r => r.url().includes('/weather/threshold') && r.request().method() === 'PUT')
  await page.keyboard.press('Space')
  await saved
  await expect(button).toHaveText('Gespeichert ✓')
  await expect(button).toBeFocused()
})

test('Regenschwelle: Wer während des Speicherns weitertippt, behält seine Eingabe, und doppeltes Absenden sendet nur einmal', async ({ page }) => {
  await showWeatherAsConfigured(page)
  await login(page)
  await openAdminSection(page, 'anbindungen', 'wetter')
  const input = page.getByLabel('Aufgaben entfallen ab')
  await expect(input).not.toHaveValue('')

  let puts = 0
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/weather/threshold', async route => {
    puts++
    await held
    await route.continue()
  })

  await input.fill('6')
  await input.press('Enter')
  await expect.poll(() => puts).toBe(1)
  await input.press('Enter') // zweites Absenden, solange das erste läuft
  await input.fill('9')
  const done = page.waitForResponse(r => r.url().includes('/weather/threshold') && r.request().method() === 'PUT')
  release()
  await done
  await expect(page.locator('[data-testid="weather-threshold-save"]')).toHaveText('Gespeichert ✓')
  await expect(page.getByRole('status').filter({ hasText: 'Gespeichert: Aufgaben entfallen ab 6 mm Regen.' })).toHaveCount(1)
  await expect(input).toHaveValue('9')
  expect(puts).toBe(1)
})

test('Regenschwelle: Eine Statusantwort, die vom Speichern überholt wird, setzt das Feld nicht auf den alten Wert zurück', async ({ page }) => {
  await login(page)
  // Erste Antwort sofort, die zweite ("Aktualisieren") erst nach dem Speichern.
  let statusCalls = 0
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/weather/status', async route => {
    statusCalls++
    const response = await route.fetch()
    const json = { ...(await response.json()), configured: true }
    if (statusCalls > 1) await held
    await route.fulfill({ response, json })
  })
  await openAdminSection(page, 'anbindungen', 'wetter')
  const input = page.getByLabel('Aufgaben entfallen ab')
  await expect(input).not.toHaveValue('')

  // Ausgangswert festlegen, damit "alt" und "neu" sicher verschieden sind.
  await input.fill('6')
  await input.press('Enter')
  await expect(page.locator('[data-testid="weather-threshold-save"]')).toHaveText('Gespeichert ✓')

  await page.getByRole('button', { name: 'Aktualisieren' }).click()
  await expect.poll(() => statusCalls).toBe(2) // hat die 6 schon gelesen, wartet noch
  await input.fill('12')
  const saved = page.waitForResponse(r => r.url().includes('/weather/threshold') && r.request().method() === 'PUT')
  await input.press('Enter')
  await saved
  await expect(input).toHaveValue('12')
  // Ein zweites "Aktualisieren", solange das erste noch läuft, darf dessen
  // veraltete Antwort nicht als frisch übernehmen.
  await page.getByRole('button', { name: 'Aktualisieren' }).click()
  const late = page.waitForResponse(r => r.url().includes('/weather/status'))
  release()
  await late
  await expect(page.getByText('Lädt…')).toHaveCount(0)
  await expect(input).toHaveValue('12')
})

test('Regenschwelle: Scheitert "Aktualisieren", bleiben Feld und Eingabe stehen, mit Hinweis statt "Nicht konfiguriert"', async ({ page }) => {
  await login(page)
  let fail = false
  await page.route('**/api/weather/status', async route => {
    if (fail) return route.fulfill({ status: 500, json: { error: 'Interner Fehler' } })
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), configured: true } })
  })
  await openAdminSection(page, 'anbindungen', 'wetter')
  const input = page.getByLabel('Aufgaben entfallen ab')
  await expect(input).not.toHaveValue('')
  await input.fill('9')

  fail = true
  await page.getByRole('button', { name: 'Aktualisieren' }).click()
  await expect(page.locator('[data-testid="weather-load-error"]')).toHaveText('Der Wetter-Stand konnte nicht geladen werden. Du siehst den letzten bekannten Stand.')
  await expect(input).toHaveValue('9')
  await expect(page.getByText('Nicht konfiguriert', { exact: false })).toHaveCount(0)

  fail = false
  await page.getByRole('button', { name: 'Aktualisieren' }).click()
  await expect(page.locator('[data-testid="weather-load-error"]')).toHaveCount(0)
  await expect(input).toHaveValue('9')
})
