import { test, expect } from '@playwright/test'
import { attachErrorCollector, login, openAdminSection } from './helpers.js'

// The e2e admin (E2E_EMAIL from helpers.js) manages three dedicated
// throwaway users seeded in backend/scripts/e2e-seed.js, kept separate from
// any account another spec logs in with.
//
// Die Nutzerverwaltung liegt in der Verwaltung, Reiter "Haushalt", Abschnitt
// "Personen" (DESIGN.md, Bedienmuster 1). Destruktive Aktionen laufen
// seit Phase 2 über einen eigenen Bestätigungsdialog (statt window.confirm) -
// Bestätigung per Klick auf [data-testid="confirm-dialog-confirm"].

// Jede Person ist eine Zeile zum Antippen; Rolle, Zugriff und Löschen liegen
// im Dialog dahinter (DESIGN.md, Bedienmuster 4). Die eigene Zeile hat keinen.
async function openPerson(page, email) {
  const row = page.locator(`[data-testid="user-row"][data-user-email="${email}"]`)
  await row.click()
  const dialog = page.locator('[data-testid="person-dialog"]')
  await expect(dialog).toBeVisible()
  return { row, dialog }
}

test('admin can approve and then lock a pending user', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)

  await openAdminSection(page, 'haushalt', 'personen')
  await expect(page.locator('#personen-header')).toContainText('1 wartet')

  // In der Liste stehen keine Aktionen mehr, nur der Stand.
  await expect(page.locator('[data-testid="user-row"] [data-testid="delete-user"]')).toHaveCount(0)
  const { row, dialog } = await openPerson(page, 'e2e-pending@example.com')
  await expect(row).toHaveAttribute('data-user-approved', 'false')
  await expect(row).toContainText('Wartet auf Freischaltung')

  // Approving a pending user needs no confirmation.
  await dialog.getByRole('button', { name: 'Freischalten' }).click()
  await expect(row).toHaveAttribute('data-user-approved', 'true')
  await expect(page.locator('#personen-header')).not.toContainText('wartet')
  const access = dialog.getByRole('switch', { name: 'Darf sich anmelden' })
  await expect(access).toHaveAttribute('aria-checked', 'true')

  // Locking a previously-approved user goes through the confirm dialog since
  // it immediately revokes access. Escape closes only the confirmation.
  await access.click()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-testid="confirm-dialog-confirm"]')).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(row).toHaveAttribute('data-user-approved', 'true')
  await access.click()
  await page.locator('[data-testid="confirm-dialog-confirm"]').click()
  await expect(row).toHaveAttribute('data-user-approved', 'false')
  // Noch nie angemeldet und ohne Zugriff: gilt wieder als wartend.
  await expect(dialog.getByRole('button', { name: 'Freischalten' })).toBeVisible()

  // Schließen gibt den Fokus an die Zeile zurück.
  await dialog.getByRole('button', { name: 'Schließen' }).last().click()
  await expect(dialog).toHaveCount(0)
  await expect(row).toBeFocused()

  expect(errors).toEqual([])
})

test('admin can promote a user to admin and back', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)

  await openAdminSection(page, 'haushalt', 'personen')

  const { row, dialog } = await openPerson(page, 'e2e-plain@example.com')
  const adminBadge = row.getByText('Admin', { exact: true })
  await expect(row).toHaveAttribute('data-user-role', 'user')
  await expect(adminBadge).toHaveCount(0)
  await expect(dialog.locator('[data-testid="role-member"]')).toHaveAttribute('aria-pressed', 'true')

  // Die gewählte Rolle noch einmal anzutippen ändert nichts und fragt nicht.
  await dialog.locator('[data-testid="role-member"]').click()
  await expect(page.locator('[data-testid="confirm-dialog-confirm"]')).toHaveCount(0)

  await dialog.locator('[data-testid="role-admin"]').click()
  await page.locator('[data-testid="confirm-dialog-confirm"]').click()
  await expect(row).toHaveAttribute('data-user-role', 'admin')
  await expect(adminBadge).toBeVisible()
  await expect(dialog.locator('[data-testid="role-admin"]')).toHaveAttribute('aria-pressed', 'true')

  await dialog.locator('[data-testid="role-member"]').click()
  await page.locator('[data-testid="confirm-dialog-confirm"]').click()
  await expect(row).toHaveAttribute('data-user-role', 'user')
  await expect(adminBadge).toHaveCount(0)

  expect(errors).toEqual([])
})

test('the own row is not a button and opens no dialog', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)

  await openAdminSection(page, 'haushalt', 'personen')

  const ownRow = page.locator('[data-testid="user-row"][data-user-email="e2e@example.com"]')
  await expect(ownRow).toBeVisible()
  await expect(ownRow).toContainText('Du')
  expect(await ownRow.evaluate(el => el.tagName)).toBe('DIV')
  await ownRow.click()
  await expect(page.locator('[data-testid="person-dialog"]')).toHaveCount(0)

  expect(errors).toEqual([])
})

test('admin can permanently delete a user', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)

  await openAdminSection(page, 'haushalt', 'personen')

  const { row, dialog } = await openPerson(page, 'e2e-delete-me@example.com')

  // Abbrechen der Rückfrage lässt Person und Dialog stehen.
  await dialog.locator('[data-testid="delete-user"]').click()
  await page.locator('[data-testid="confirm-dialog-cancel"]').click()
  await expect(dialog).toBeVisible()
  await expect(row).toBeVisible()

  await dialog.locator('[data-testid="delete-user"]').click()
  await page.locator('[data-testid="confirm-dialog-confirm"]').click()
  await expect(row).toHaveCount(0)
  // Die Person gibt es nicht mehr: Der Dialog schließt sich von selbst.
  await expect(dialog).toHaveCount(0)

  // Reload to confirm the deletion was persisted server-side, not just
  // held in local optimistic state.
  await openAdminSection(page, 'haushalt', 'personen')
  await expect(page.locator('[data-testid="user-row"][data-user-email="e2e@example.com"]')).toBeVisible()
  await expect(page.locator('[data-testid="user-row"][data-user-email="e2e-delete-me@example.com"]')).toHaveCount(0)

  expect(errors).toEqual([])
})
