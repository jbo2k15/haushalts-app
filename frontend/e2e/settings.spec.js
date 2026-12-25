import { test, expect } from '@playwright/test'
import { attachErrorCollector, login, expandAdminSection, openAdminSection } from './helpers.js'

// Own account so name/vacation changes here can't leak into other specs
// (e.g. the name shows up in StatsSection on Home) - must match
// backend/scripts/e2e-seed.js.
const SETTINGS_EMAIL = 'e2e-settings@example.com'
const SETTINGS_PASSWORD = 'E2eSettings1234!'

test('theme toggle switches the .dark class and persists across reload', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page, { email: SETTINGS_EMAIL, password: SETTINGS_PASSWORD })

  await page.goto('/settings')

  await page.locator('[data-testid="theme-dark"]').click()
  await expect(page.locator('html')).toHaveClass(/dark/)

  await page.reload()
  await expect(page.locator('html')).toHaveClass(/dark/)

  await page.locator('[data-testid="theme-light"]').click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)

  // Leave it back on "system" so it doesn't affect whichever spec runs next.
  await page.locator('[data-testid="theme-system"]').click()

  expect(errors).toEqual([])
})

test('zoom controls change the root font size and persist across reload', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page, { email: SETTINGS_EMAIL, password: SETTINGS_PASSWORD })

  await page.goto('/settings')

  await expect(page.locator('[data-testid="zoom-level"]')).toHaveText('100%')
  await expect(page.locator('html')).toHaveCSS('font-size', '16px') // 100% of the 16px browser default
  await expect(page.locator('[data-testid="zoom-reset"]')).toHaveCount(0)

  await page.locator('[data-testid="zoom-increase"]').click()
  await expect(page.locator('[data-testid="zoom-level"]')).toHaveText('110%')
  await expect(page.locator('html')).toHaveCSS('font-size', '17.6px')

  await page.reload()
  await expect(page.locator('[data-testid="zoom-level"]')).toHaveText('110%')
  await expect(page.locator('html')).toHaveCSS('font-size', '17.6px')

  await page.locator('[data-testid="zoom-decrease"]').click()
  await expect(page.locator('[data-testid="zoom-level"]')).toHaveText('100%')
  await expect(page.locator('[data-testid="zoom-reset"]')).toHaveCount(0)

  // Leave it back at the default so it doesn't affect whichever spec runs next.
  expect(errors).toEqual([])
})

test('zoom reset button returns to 100% and only shows away from the default', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page, { email: SETTINGS_EMAIL, password: SETTINGS_PASSWORD })

  await page.goto('/settings')

  await page.locator('[data-testid="zoom-increase"]').click()
  await page.locator('[data-testid="zoom-increase"]').click()
  await expect(page.locator('[data-testid="zoom-level"]')).toHaveText('120%')

  const resetButton = page.locator('[data-testid="zoom-reset"]')
  await expect(resetButton).toBeVisible()
  await resetButton.click()
  await expect(page.locator('[data-testid="zoom-level"]')).toHaveText('100%')
  await expect(resetButton).toHaveCount(0)

  expect(errors).toEqual([])
})

test('zoom buttons disable at the min/max levels', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page, { email: SETTINGS_EMAIL, password: SETTINGS_PASSWORD })

  await page.goto('/settings')

  const decrease = page.locator('[data-testid="zoom-decrease"]')
  const increase = page.locator('[data-testid="zoom-increase"]')

  for (let i = 0; i < 3; i++) await increase.click()
  await expect(page.locator('[data-testid="zoom-level"]')).toHaveText('130%')
  await expect(increase).toBeDisabled()

  for (let i = 0; i < 4; i++) await decrease.click()
  await expect(page.locator('[data-testid="zoom-level"]')).toHaveText('85%')
  await expect(decrease).toBeDisabled()

  // Leave it back at the default so it doesn't affect whichever spec runs next.
  await increase.click()
  await expect(page.locator('[data-testid="zoom-level"]')).toHaveText('100%')

  expect(errors).toEqual([])
})

test('changing the display name persists across reload', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page, { email: SETTINGS_EMAIL, password: SETTINGS_PASSWORD })

  await page.goto('/settings')

  const nameInput = page.locator('[data-testid="name-input"]')
  await expect(nameInput).toHaveValue('E2E Settings User')

  await nameInput.fill('E2E Settings User Renamed')
  await page.locator('[data-testid="save-name"]').click()
  await expect(page.getByText('Gespeichert ✓')).toBeVisible()

  await page.reload()
  await expect(page.locator('[data-testid="name-input"]')).toHaveValue('E2E Settings User Renamed')

  // Restore the original name for the next test run.
  await page.locator('[data-testid="name-input"]').fill('E2E Settings User')
  await page.locator('[data-testid="save-name"]').click()

  expect(errors).toEqual([])
})

test('rejects an empty display name', async ({ page }) => {
  // No attachErrorCollector here — the intentional 400 response surfaces as
  // a benign "Failed to load resource" console entry, same as the
  // auth/refresh 401 case helpers.js already special-cases.
  await login(page, { email: SETTINGS_EMAIL, password: SETTINGS_PASSWORD })

  await page.goto('/settings')
  await page.locator('[data-testid="name-input"]').fill('   ')
  await page.locator('[data-testid="save-name"]').click()
  await expect(page.getByText('Name darf nicht leer sein')).toBeVisible()
})

test('vacation mode toggle persists across reload', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page, { email: SETTINGS_EMAIL, password: SETTINGS_PASSWORD })

  await page.goto('/settings')

  const toggle = page.locator('[data-testid="vacation-toggle"]')
  await expect(toggle).toHaveAttribute('data-vacation-enabled', 'false')

  await toggle.click()
  await expect(toggle).toHaveAttribute('data-vacation-enabled', 'true')

  await page.reload()
  await expect(page.locator('[data-testid="vacation-toggle"]')).toHaveAttribute('data-vacation-enabled', 'true')

  // Reset for the next test run.
  await page.locator('[data-testid="vacation-toggle"]').click()
  await expect(page.locator('[data-testid="vacation-toggle"]')).toHaveAttribute('data-vacation-enabled', 'false')

  expect(errors).toEqual([])
})

test('weather-notification toggle persists across reload', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page, { email: SETTINGS_EMAIL, password: SETTINGS_PASSWORD })

  await page.goto('/settings')

  const toggle = page.locator('[data-testid="weather-notify-toggle"]')
  await expect(toggle).toHaveAttribute('data-weather-notify-enabled', 'true') // Default: an

  await toggle.click()
  await expect(toggle).toHaveAttribute('data-weather-notify-enabled', 'false')

  await page.reload()
  await expect(page.locator('[data-testid="weather-notify-toggle"]')).toHaveAttribute('data-weather-notify-enabled', 'false')

  // Reset for the next test run.
  await page.locator('[data-testid="weather-notify-toggle"]').click()
  await expect(page.locator('[data-testid="weather-notify-toggle"]')).toHaveAttribute('data-weather-notify-enabled', 'true')

  expect(errors).toEqual([])
})

test('normale Nutzer sehen die Erinnerungszeiten nur (legt der Admin fest)', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page, { email: SETTINGS_EMAIL, password: SETTINGS_PASSWORD }) // role: user

  await page.goto('/settings')
  const hint = page.locator('[data-testid="reminder-times-readonly-hint"]')
  await expect(hint).toContainText('Erinnert wird täglich um')
  await expect(hint).toContainText('ein Admin legt sie fest')
  // Nichts Haushaltsweites in den persönlichen Einstellungen.
  await expect(page.locator('[data-testid="daily-time"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="save-notification-settings"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="household-link"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="user-row"]')).toHaveCount(0)

  // Die Verwaltung bleibt für normale Nutzer gesperrt.
  await page.goto('/admin?tab=haushalt')
  await page.waitForURL('/')

  expect(errors).toEqual([])
})

test('Admin speichert die Erinnerungszeiten für alle (Verwaltung → Haushalt)', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page) // E2E-Standardnutzer ist Admin

  // Der Weg aus den Einstellungen: Dort steht nur noch der Verweis.
  await page.goto('/settings')
  await expect(page.locator('[data-testid="daily-time"]')).toHaveCount(0)
  await page.locator('[data-testid="household-link"]').click()
  await expect(page).toHaveURL(/\/admin\?tab=haushalt$/)
  await expect(page.getByRole('tab', { name: 'Haushalt' })).toHaveAttribute('aria-selected', 'true')
  await expandAdminSection(page, 'erinnerungszeiten')

  await page.locator('[data-testid="daily-time"]').fill('18:30')
  await page.locator('[data-testid="weekly-day"]').selectOption('2')
  await page.locator('[data-testid="weekly-time"]').fill('07:45')
  await page.locator('[data-testid="monthly-day"]').selectOption('15')
  await page.locator('[data-testid="monthly-time"]').fill('17:30')
  await page.locator('[data-testid="save-notification-settings"]').click()
  await expect(page.getByText('Gespeichert ✓')).toBeVisible()

  // Gespeichert wird an Ort und Stelle; die Zeile darüber zeigt den neuen Stand.
  await expect(page).toHaveURL(/\/admin\?tab=haushalt$/)
  await expect(page.locator('#erinnerungszeiten-header')).toContainText('täglich um 18:30 Uhr, dienstags um 07:45 Uhr und am 15. des Monats um 17:30 Uhr')

  await openAdminSection(page, 'haushalt', 'erinnerungszeiten')
  await expect(page.locator('[data-testid="daily-time"]')).toHaveValue('18:30')
  await expect(page.locator('[data-testid="weekly-day"]')).toHaveValue('2')
  await expect(page.locator('[data-testid="weekly-time"]')).toHaveValue('07:45')
  await expect(page.locator('[data-testid="monthly-day"]')).toHaveValue('15')
  await expect(page.locator('[data-testid="monthly-time"]')).toHaveValue('17:30')

  expect(errors).toEqual([])
})
