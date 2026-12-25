import { test, expect } from '@playwright/test'
import { attachErrorCollector, login, deleteTaskViaEdit } from './helpers.js'

test('admin can mark a daily task as weather-dependent and unmark it again', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)
  await page.goto('/admin')

  const title = `E2E Weather Task ${Date.now()}`

  await page.getByRole('button', { name: '+ Neue Aufgabe' }).click()
  await page.getByLabel('Titel').fill(title)
  // Optional setting behind "Mehr Optionen". Type defaults to "Täglich",
  // which is required for the checkbox to appear.
  await expect(page.getByLabel('Entfällt bei Regen')).toHaveCount(0)
  await page.locator('[data-testid="task-more-options-toggle"]').click()
  await page.getByLabel('Entfällt bei Regen').check()
  await page.getByRole('button', { name: 'Aufgabe erstellen' }).click()

  const row = page.locator('[data-testid="sortable-task"]', { hasText: title })
  await expect(row).toContainText('☔ Entfällt bei Regen')

  await row.locator('[data-testid="task-edit"]').click()
  // Beim Bearbeiten sind die Optionen von Anfang an offen.
  const modalCheckbox = page.getByLabel('Entfällt bei Regen')
  await expect(modalCheckbox).toBeChecked()
  await modalCheckbox.uncheck()
  await page.getByRole('button', { name: 'Speichern' }).click()

  await expect(row).not.toContainText('☔ Entfällt bei Regen')

  // Aufräumen - andere Tests (z.B. drag-drop-reorder) erwarten eine feste
  // Liste seed-basierter Aufgaben und laufen gegen dieselbe geteilte DB.
  await deleteTaskViaEdit(page, row)

  expect(errors).toEqual([])
})
