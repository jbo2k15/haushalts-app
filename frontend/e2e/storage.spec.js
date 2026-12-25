import { test, expect } from '@playwright/test'
import { attachErrorCollector, login } from './helpers.js'

test('Vorrat: Lagerort, Kategorie und Artikel anlegen, Menge ändern, Artikel löschen', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page) // seed-Admin, siehe helpers.js

  await page.getByTestId('nav-storage').click()
  await expect(page).toHaveURL('/storage')
  await expect(page.getByRole('heading', { name: 'Vorrat' })).toBeVisible()

  // Lagerort anlegen (Admin-only, über "Orte verwalten") - noch kein Ort
  // vorhanden -> Modal startet über den Leerzustand-Link.
  await page.getByRole('button', { name: '+ Lagerort anlegen' }).click()
  await page.getByRole('button', { name: '+ Lagerort', exact: true }).click()
  await page.getByPlaceholder('Name des Lagerorts').fill('E2E Kühlschrank Garage')
  await page.getByRole('button', { name: 'Anlegen', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Orte verwalten' }).getByText('E2E Kühlschrank Garage')).toBeVisible()
  await page.getByRole('button', { name: 'Schließen' }).click()

  // Kategorie anlegen (offen für alle)
  await page.getByRole('button', { name: '+ Kategorie' }).click()
  await page.getByPlaceholder('Name der Kategorie').fill('E2E Konserven')
  await page.getByRole('button', { name: 'Anlegen' }).click()
  await expect(page.getByText('E2E Konserven')).toBeVisible()

  // Artikel anlegen über das Modal
  await page.getByRole('button', { name: '+ Artikel' }).click()
  await page.getByLabel('Name').fill('E2E Tomaten')
  await page.getByLabel('Menge', { exact: true }).fill('2')
  await page.getByRole('button', { name: 'Speichern' }).click()

  const row = page.locator('[data-testid="storage-item-row"][data-item-name="E2E Tomaten"]')
  await expect(row).toBeVisible()
  await expect(row.getByTestId('item-quantity')).toHaveText('2')

  // Menge per Stepper erhöhen/verringern
  await row.getByRole('button', { name: 'Menge erhöhen' }).click()
  await expect(row.getByTestId('item-quantity')).toHaveText('3')
  await row.getByRole('button', { name: 'Menge verringern' }).click()
  await row.getByRole('button', { name: 'Menge verringern' }).click()
  await expect(row.getByTestId('item-quantity')).toHaveText('1')

  // Kommazahl über das Bearbeiten-Modal (Komma-Eingabe), Stepper rechnet weiter
  await row.getByRole('button', { name: 'E2E Tomaten', exact: true }).click()
  await page.getByLabel('Menge', { exact: true }).fill('1,5')
  await page.getByRole('button', { name: 'Speichern' }).click()
  await expect(row.getByTestId('item-quantity')).toHaveText('1,5')
  const increased = page.waitForResponse(r => r.url().endsWith('/adjust'))
  await row.getByRole('button', { name: 'Menge erhöhen' }).click()
  await expect(row.getByTestId('item-quantity')).toHaveText('2,5')
  // Erst speichern lassen: Plus und Minus kurz nacheinander heben sich auf.
  expect((await (await increased).json()).quantity).toBe(2.5)

  // Veralteter Bildschirm: Der Bestand sinkt anderswo um 0,5, diese Seite zeigt
  // noch 2,5. Minus zieht vom echten Bestand ab (2 - 1 = 1), statt 1,5 zu speichern.
  const adjusted = page.waitForResponse(r => r.url().endsWith('/adjust'))
  let elsewhere = false
  await page.route('**/api/storage/items/*/adjust', async route => {
    if (!elsewhere) {
      elsewhere = true
      const response = await route.fetch({ postData: JSON.stringify({ delta: -0.5 }) })
      expect(response.ok()).toBe(true)
    }
    await route.continue()
  })
  await row.getByRole('button', { name: 'Menge verringern' }).click()
  expect((await (await adjusted).json()).quantity).toBe(1)
  await expect(row.getByTestId('item-quantity')).toHaveText('1')
  await page.unroute('**/api/storage/items/*/adjust')

  // Komplett löschen (nicht nur Menge auf 0): In der Zeile gibt es kein
  // Löschen mehr, es liegt im Bearbeiten-Dialog.
  await expect(row.getByRole('button', { name: /löschen/i })).toHaveCount(0)
  await row.getByTestId('item-edit').click()
  await page.getByTestId('item-delete').click()
  await page.locator('[data-testid="confirm-dialog-confirm"]').click()
  await expect(row).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  expect(errors).toEqual([])
})

test('Vorrat: Einkaufsliste + Home-Hinweis bei knappem Bestand', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)

  await page.getByTestId('nav-storage').click()
  // Aus dem ersten Test existiert bereits "E2E Kühlschrank Garage" -> Modal
  // diesmal über das Zahnrad an der Orts-Chip-Karte öffnen, nicht über den
  // Leerzustand-Link.
  await page.getByRole('button', { name: 'Orte verwalten' }).click()
  await page.getByRole('button', { name: '+ Lagerort', exact: true }).click()
  await page.getByPlaceholder('Name des Lagerorts').fill('E2E Vorratsschrank')
  await page.getByRole('button', { name: 'Anlegen' }).click()
  await page.getByRole('button', { name: 'Schließen' }).click()
  await page.getByRole('button', { name: '+ Kategorie' }).click()
  await page.getByPlaceholder('Name der Kategorie').fill('E2E Backen')
  await page.getByRole('button', { name: 'Anlegen' }).click()

  // Artikel direkt mit knapper Menge (0) und expliziter Mindestmenge anlegen
  await page.getByRole('button', { name: '+ Artikel' }).click()
  await page.getByLabel('Name').fill('E2E Mehl')
  await page.getByLabel('Menge', { exact: true }).fill('0')
  await page.getByLabel('Mindestmenge').fill('2')
  await page.getByRole('button', { name: 'Speichern' }).click()

  // Erscheint in der Einkaufsliste (eigener Bereich, getrennt von der Bestandsliste)
  const shoppingRow = page.locator('[data-testid="shopping-list-row"][data-item-name="E2E Mehl"]')
  await expect(shoppingRow).toBeVisible()

  // Home zeigt den Hinweis-Banner und führt zurück zum Vorrat-Tab
  await page.getByTestId('nav-home').click()
  await expect(page).toHaveURL('/')
  const banner = page.getByRole('button', { name: /Artikel im Vorrat (ist|sind) knapp/ })
  await expect(banner).toBeVisible()
  await banner.click()
  await expect(page).toHaveURL('/storage')

  // Abhaken hebt die Menge auf die Mindestmenge an, statt zu löschen
  await page.getByRole('button', { name: /^E2E Mehl .+ als eingekauft markieren$/ }).click()
  await expect(shoppingRow).toHaveCount(0)
  const itemRow = page.locator('[data-testid="storage-item-row"][data-item-name="E2E Mehl"]')
  await expect(itemRow.getByTestId('item-quantity')).toHaveText('3') // Mindestmenge(2) + 1

  expect(errors).toEqual([])
})
