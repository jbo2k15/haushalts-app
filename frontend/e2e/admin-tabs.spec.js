import { test, expect } from '@playwright/test'
import { attachErrorCollector, login } from './helpers.js'

// Verwaltung in drei Reitern (DESIGN.md, Bedienmuster 1 bis 3): was beim
// Wechseln, Zuklappen und bei fehlgeschlagenen Abrufen passiert.

test('eine angefangene neue Aufgabe übersteht den Reiterwechsel, zugeklappte Optionen nennen ihre Werte', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)
  await page.goto('/admin')

  await page.getByRole('button', { name: '+ Neue Aufgabe' }).click()
  await page.getByLabel('Titel').fill('E2E Entwurf')

  // Zugeklappt und nichts gesetzt: Die Zeile nennt, was dahinter liegt.
  const summary = page.locator('[data-testid="task-more-options-summary"]')
  await expect(summary).toHaveText('Priorität, feste Tage, Tageszeit, Wetter, Pause')

  const more = page.locator('[data-testid="task-more-options-toggle"]')
  await more.click()
  await page.getByLabel('Entfällt bei Regen').check()
  await page.getByLabel('Priorität').selectOption('high')
  await page.getByRole('button', { name: 'Mo', exact: true }).click()

  // Wieder zugeklappt: Kein gesetzter Wert wird unsichtbar mitgeschickt.
  await more.click()
  await expect(page.getByLabel('Entfällt bei Regen')).toHaveCount(0)
  await expect(summary).toHaveText('Priorität hoch · nur Mo · entfällt bei Regen')

  // Reiter wechseln und zurück: Titel und Optionen sind noch da.
  await page.getByRole('tab', { name: 'Haushalt' }).click()
  await expect(page.getByText('Alles hier gilt für den ganzen Haushalt.')).toBeVisible()
  await page.getByRole('tab', { name: 'Aufgaben' }).click()
  await expect(page.getByLabel('Titel')).toHaveValue('E2E Entwurf')
  await expect(summary).toHaveText('Priorität hoch · nur Mo · entfällt bei Regen')

  // Nichts angelegt: Abbrechen verwirft den Entwurf.
  await page.getByRole('button', { name: 'Abbrechen' }).click()
  await expect(page.locator('[data-testid="sortable-task"]', { hasText: 'E2E Entwurf' })).toHaveCount(0)
  await page.getByRole('button', { name: '+ Neue Aufgabe' }).click()
  await expect(page.getByLabel('Titel')).toHaveValue('')

  expect(errors).toEqual([])
})

test('ein unbekannter Reiter in der Adresse zeigt die Aufgaben', async ({ page }) => {
  await login(page)
  await page.goto('/admin?tab=gibtsnicht')
  await expect(page.getByRole('tab', { name: 'Aufgaben' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('[data-testid="sortable-task"]').first()).toBeVisible()
})

test('ungespeicherte Erinnerungszeiten bleiben, wenn ein anderer Abschnitt geöffnet wird', async ({ page }) => {
  await login(page)
  await page.goto('/admin?tab=haushalt')
  await page.locator('#erinnerungszeiten-header').click()
  const before = await page.locator('[data-testid="daily-time"]').inputValue()
  await page.locator('[data-testid="daily-time"]').fill('06:15')

  await page.locator('#personen-header').click()
  await expect(page.locator('[data-testid="daily-time"]')).toBeHidden()
  await page.locator('#erinnerungszeiten-header').click()
  await expect(page.locator('[data-testid="daily-time"]')).toHaveValue('06:15')

  // Nicht gespeichert: Nach dem Neuladen gilt wieder der alte Wert.
  await page.reload()
  await page.locator('#erinnerungszeiten-header').click()
  await expect(page.locator('[data-testid="daily-time"]')).toHaveValue(before)
})

// Ein fehlgeschlagener Abruf darf nicht wie ein echter Stand aussehen
// ("Keine Pause aktiv", "0 Personen"), sonst verlässt sich jemand darauf.
test('fehlgeschlagene Abrufe zeigen keinen erfundenen Stand', async ({ page }) => {
  await login(page)
  await page.route('**/api/pauses/global', route => route.abort())
  await page.route('**/api/users', route => route.abort())
  await page.route('**/api/users/notifications', route => route.abort())
  await page.route('**/api/tasks/admin', route => route.abort())

  await page.goto('/admin')
  await expect(page.locator('#global-pause-header')).toContainText('Stand nicht abrufbar')
  await expect(page.locator('#global-pause-header')).not.toContainText('Keine Pause aktiv')
  await expect(page.getByRole('alert')).toContainText('Die Aufgaben konnten nicht geladen werden')
  await expect(page.getByText('Keine Aufgaben')).toHaveCount(0)

  await page.getByRole('tab', { name: 'Haushalt' }).click()
  await expect(page.locator('#personen-header')).toContainText('Stand nicht abrufbar')
  await expect(page.locator('#personen-header')).not.toContainText('Personen ·')
  await expect(page.locator('#erinnerungszeiten-header')).toContainText('Stand nicht abrufbar')
  await page.locator('#erinnerungszeiten-header').click()
  await expect(page.locator('#erinnerungszeiten-panel')).toContainText('konnten nicht geladen werden')
  await expect(page.locator('[data-testid="daily-time"]')).toHaveCount(0)

  await page.getByRole('tab', { name: 'Anbindungen' }).click()
  await expect(page.locator('#abfallkalender-header')).toContainText('Stand nicht abrufbar')
  await expect(page.locator('#dienstplan-header')).toContainText('Stand nicht abrufbar')
})
