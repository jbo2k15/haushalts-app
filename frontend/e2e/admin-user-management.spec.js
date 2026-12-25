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

test('admin can approve and then lock a pending user', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)

  await openAdminSection(page, 'haushalt', 'personen')

  const row = page.locator('[data-testid="user-row"][data-user-email="e2e-pending@example.com"]')
  await expect(row).toHaveAttribute('data-user-approved', 'false')
  await expect(row.getByRole('button', { name: 'Freischalten' })).toBeVisible()

  // Approving a pending user needs no confirmation.
  await row.locator('[data-testid="toggle-approve"]').click()
  await expect(row).toHaveAttribute('data-user-approved', 'true')
  await expect(row.getByRole('button', { name: 'Sperren' })).toBeVisible()

  // Locking a previously-approved user goes through the confirm dialog since
  // it immediately revokes access.
  await row.locator('[data-testid="toggle-approve"]').click()
  await page.locator('[data-testid="confirm-dialog-confirm"]').click()
  await expect(row).toHaveAttribute('data-user-approved', 'false')
  await expect(row.getByRole('button', { name: 'Freischalten' })).toBeVisible()

  expect(errors).toEqual([])
})

test('admin can promote a user to admin and back', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)

  await openAdminSection(page, 'haushalt', 'personen')

  const row = page.locator('[data-testid="user-row"][data-user-email="e2e-plain@example.com"]')
  const adminBadge = row.locator('span', { hasText: 'Admin' }) // excludes the "↑ Admin" button (different tag)
  await expect(row).toHaveAttribute('data-user-role', 'user')
  await expect(adminBadge).toHaveCount(0)

  await row.locator('[data-testid="toggle-role"]').click()
  await page.locator('[data-testid="confirm-dialog-confirm"]').click()
  await expect(row).toHaveAttribute('data-user-role', 'admin')
  await expect(adminBadge).toBeVisible()

  await row.locator('[data-testid="toggle-role"]').click()
  await page.locator('[data-testid="confirm-dialog-confirm"]').click()
  await expect(row).toHaveAttribute('data-user-role', 'user')
  await expect(adminBadge).toHaveCount(0)

  expect(errors).toEqual([])
})

test('admin cannot see a delete button on their own row', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)

  await openAdminSection(page, 'haushalt', 'personen')

  const ownRow = page.locator('[data-testid="user-row"][data-user-email="e2e@example.com"]')
  await expect(ownRow).toBeVisible()
  await expect(ownRow.locator('[data-testid="delete-user"]')).toHaveCount(0)

  expect(errors).toEqual([])
})

test('admin can permanently delete a user', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)

  await openAdminSection(page, 'haushalt', 'personen')

  const row = page.locator('[data-testid="user-row"][data-user-email="e2e-delete-me@example.com"]')
  await expect(row).toBeVisible()

  await row.locator('[data-testid="delete-user"]').click()
  await page.locator('[data-testid="confirm-dialog-confirm"]').click()
  await expect(row).toHaveCount(0)

  // Reload to confirm the deletion was persisted server-side, not just
  // held in local optimistic state.
  await openAdminSection(page, 'haushalt', 'personen')
  await expect(page.locator('[data-testid="user-row"][data-user-email="e2e@example.com"]')).toBeVisible()
  await expect(page.locator('[data-testid="user-row"][data-user-email="e2e-delete-me@example.com"]')).toHaveCount(0)

  expect(errors).toEqual([])
})
