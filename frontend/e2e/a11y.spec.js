import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { login } from './helpers.js'

// Automatisiertes Barrierefreiheits-Audit (Redesign Phase 4). Scannt die
// zentralen Screens mit axe-core gegen die WCAG-2.0/2.1-A/AA-Regeln. Läuft im
// normalen E2E-Harness und damit auch in der CI, ist also wiederholbar statt
// einmalig. Findet axe einen Verstoß, listet die Konsole ihn samt Selektor auf,
// bevor der Test scheitert.
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

async function auditViolations(page) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze()
  if (results.violations.length > 0) {
    // Kompakte, lesbare Ausgabe: was, wie schwer, wo.
    const detail = results.violations.map(v => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map(n => n.target),
    }))
    console.log('axe violations:\n' + JSON.stringify(detail, null, 2))
  }
  return results.violations.map(v => v.id)
}

test('Login-Seite ist frei von axe-Verstößen', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible()
  expect(await auditViolations(page)).toEqual([])
})

test('Registrierung ist frei von axe-Verstößen', async ({ page }) => {
  await page.goto('/register')
  await expect(page.getByLabel('E-Mail')).toBeVisible()
  expect(await auditViolations(page)).toEqual([])
})

test('Passwort vergessen ist frei von axe-Verstößen', async ({ page }) => {
  await page.goto('/forgot-password')
  await expect(page.getByLabel('E-Mail')).toBeVisible()
  expect(await auditViolations(page)).toEqual([])
})

test('Aufgaben (Home) ist frei von axe-Verstößen', async ({ page }) => {
  await login(page)
  await expect(page.locator('[data-testid="nav-home"]')).toHaveAttribute('aria-current', 'page')
  // Der Seed legt so viele Verlaufseinträge an, dass der Kasten in sich
  // scrollt. Erst dann prüft axe, ob er per Tastatur erreichbar ist.
  const verlauf = page.getByRole('region', { name: 'Einträge im Verlauf' })
  await expect(verlauf).toBeVisible()
  expect(await verlauf.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
  expect(await auditViolations(page)).toEqual([])
})

test('Der Verlauf lässt sich mit der Tastatur erreichen und scrollen', async ({ page }) => {
  await login(page)
  const verlauf = page.getByRole('region', { name: 'Einträge im Verlauf' })
  await verlauf.focus()
  await expect(verlauf).toBeFocused()
  await page.keyboard.press('End')
  await expect.poll(() => verlauf.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
})

test('Ruhmeshalle ist frei von axe-Verstößen', async ({ page }) => {
  await login(page)
  await page.locator('[data-testid="nav-hall-of-fame"]').click()
  await expect(page).toHaveURL(/hall-of-fame/)
  await expect(page.getByRole('heading', { name: 'Ruhmeshalle' })).toBeVisible()
  // Erst scannen, wenn die von /tasks/stats abhängigen Abschnitte (Rangliste
  // bzw. "Noch keine Pokale") gerendert sind — sonst prüft axe eine noch
  // unvollständige Seite. Der E2E-Seed-Nutzer hat keine Pokale.
  await expect(page.locator('[data-testid="hof-no-trophies-row"]').first()).toBeVisible()
  expect(await auditViolations(page)).toEqual([])
})

test('Einstellungen ist frei von axe-Verstößen', async ({ page }) => {
  await login(page)
  await page.locator('[data-testid="nav-settings"]').click()
  await expect(page).toHaveURL('/settings')
  expect(await auditViolations(page)).toEqual([])
})

test('Verwaltung ist frei von axe-Verstößen', async ({ page }) => {
  // E2E-Standarduser ist Admin -> Verwaltung erreichbar.
  await login(page)
  await page.locator('[data-testid="nav-admin"]').click()
  await expect(page).toHaveURL('/admin')
  expect(await auditViolations(page)).toEqual([])

  // Auch das (per Default eingeklappte) Aufgabenformular scannen — dessen
  // Felder sind sonst nicht abgedeckt.
  await page.getByRole('button', { name: '+ Neue Aufgabe' }).click()
  await expect(page.locator('#task-title')).toBeVisible()
  expect(await auditViolations(page)).toEqual([])
})

test('Vorrat ist frei von axe-Verstößen', async ({ page }) => {
  // E2E-Standarduser ist Admin -> auch Lagerort-Verwaltung (Anlegen/
  // Umbenennen/Löschen) erreichbar.
  await login(page)
  await page.locator('[data-testid="nav-storage"]').click()
  await expect(page).toHaveURL('/storage')
  await expect(page.getByRole('heading', { name: 'Vorrat' })).toBeVisible()
  expect(await auditViolations(page)).toEqual([])

  // Lagerort anlegen und wieder umbenennen (im "Orte verwalten"-Modal), um
  // auch das Rename-Formular (nur bei existierendem Lagerort erreichbar)
  // und das Kategorie-Formular abzudecken. Noch kein Ort vorhanden -> Modal
  // startet über den Leerzustand-Link.
  await page.getByRole('button', { name: '+ Lagerort anlegen' }).click()
  await expect(page.getByRole('dialog', { name: 'Orte verwalten' })).toBeVisible()
  expect(await auditViolations(page)).toEqual([])

  await page.getByRole('button', { name: '+ Lagerort', exact: true }).click()
  await page.getByPlaceholder('Name des Lagerorts').fill('A11y-Testort')
  await page.getByRole('button', { name: 'Anlegen', exact: true }).click()
  const manageDialog = page.getByRole('dialog', { name: 'Orte verwalten' })
  await expect(manageDialog.getByText('A11y-Testort')).toBeVisible()
  expect(await auditViolations(page)).toEqual([])

  await page.getByRole('button', { name: 'Bearb.' }).first().click()
  await expect(page.getByLabel('Name des Lagerorts')).toBeVisible()
  expect(await auditViolations(page)).toEqual([])

  // Umbenennen-Formular wieder schließen (kein Cancel-Button, nur Submit).
  await page.getByRole('button', { name: 'OK' }).click()

  // Modal schließen - der neu angelegte Ort ist automatisch aktiv, die
  // Kategorie-Verwaltung passiert auf der Hauptseite, nicht im Modal.
  await page.getByRole('button', { name: 'Schließen' }).click()

  await page.getByRole('button', { name: '+ Kategorie' }).click()
  await page.getByPlaceholder('Name der Kategorie').fill('A11y-Testkategorie')
  await page.getByRole('button', { name: 'Anlegen' }).click()
  await expect(page.getByText('A11y-Testkategorie')).toBeVisible()
  expect(await auditViolations(page)).toEqual([])

  // Aufräumen: sonst bleibt der Testort für nachfolgende Storage-Tests im
  // selben Testlauf bestehen und macht z. B. "+ Kategorie" mehrdeutig.
  await page.getByRole('button', { name: 'Orte verwalten' }).click()
  await manageDialog.getByRole('button', { name: 'Löschen' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByText('A11y-Testort')).toHaveCount(0)
})

test('Vorrat mit Artikeln: Einkaufsliste und Dialog ohne Verstoß, Fokus kehrt zum Auslöser zurück', async ({ page }) => {
  await login(page)
  await page.locator('[data-testid="nav-storage"]').click()
  await expect(page.getByRole('heading', { name: 'Vorrat' })).toBeVisible()

  // Eigener Ort mit einem knappen Artikel: Erst damit gibt es die
  // Einkaufsliste und eine Artikelzeile, die ein fast leerer Vorrat nicht hat.
  await page.getByRole('button', { name: /^(\+ Lagerort anlegen|Orte verwalten)$/ }).click()
  const manageDialog = page.getByRole('dialog', { name: 'Orte verwalten' })
  await page.getByRole('button', { name: '+ Lagerort', exact: true }).click()
  await page.getByPlaceholder('Name des Lagerorts').fill('A11y-Vorratsort')
  await page.getByRole('button', { name: 'Anlegen', exact: true }).click()
  await expect(manageDialog.getByText('A11y-Vorratsort')).toBeVisible()
  await page.getByRole('button', { name: 'Schließen' }).click()
  await page.getByRole('button', { name: '+ Kategorie' }).click()
  await page.getByPlaceholder('Name der Kategorie').fill('A11y-Kategorie')
  await page.getByRole('button', { name: 'Anlegen' }).click()
  await page.getByRole('button', { name: '+ Artikel' }).click()
  await page.getByLabel('Name').fill('A11y-Artikel')
  await page.getByLabel('Menge', { exact: true }).fill('0')
  await page.getByLabel('Mindestmenge').fill('2')
  await page.getByRole('button', { name: 'Speichern' }).click()

  // Einkaufsliste: Der vorgelesene Name enthält den sichtbaren Text (Artikel
  // und Lagerort), sonst findet Sprachsteuerung die Zeile nicht.
  const shoppingRow = page.locator('[data-testid="shopping-list-row"][data-item-name="A11y-Artikel"]')
  await expect(shoppingRow).toBeVisible()
  await expect(shoppingRow).toHaveAccessibleName('A11y-Artikel A11y-Vorratsort als eingekauft markieren')
  expect(await auditViolations(page)).toEqual([])

  // Dialog per Tastatur öffnen, prüfen, mit Escape schließen: Der Fokus liegt
  // danach wieder auf dem Knopf, der den Dialog geöffnet hat.
  const itemRow = page.locator('[data-testid="storage-item-row"][data-item-name="A11y-Artikel"]')
  const nameButton = itemRow.getByRole('button', { name: 'A11y-Artikel', exact: true })
  await nameButton.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Artikel bearbeiten' })).toBeVisible()
  expect(await auditViolations(page)).toEqual([])
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(nameButton).toBeFocused()

  // Dasselbe für die Rückfrage beim Löschen: Abbrechen gibt den Fokus zurück.
  const deleteButton = itemRow.getByRole('button', { name: 'A11y-Artikel löschen' })
  await deleteButton.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('confirm-dialog-confirm')).toBeVisible()
  expect(await auditViolations(page)).toEqual([])
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('confirm-dialog-confirm')).toHaveCount(0)
  await expect(deleteButton).toBeFocused()

  // Aufräumen, damit die Storage-Tests danach ihren gewohnten Zustand finden.
  await page.getByRole('button', { name: 'Orte verwalten' }).click()
  await manageDialog.getByRole('button', { name: 'Löschen' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByText('A11y-Vorratsort')).toHaveCount(0)
})

// Bisher lief das Audit nur im hellen Design. Im dunklen gelten andere Farben
// und damit andere Kontraste.
test.describe('dunkles Design', () => {
  test.use({ colorScheme: 'dark' })

  for (const [name, testId, url] of [
    ['Aufgaben', 'nav-home', '/'],
    ['Vorrat', 'nav-storage', '/storage'],
    ['Ruhmeshalle', 'nav-hall-of-fame', '/hall-of-fame'],
    ['Verwaltung', 'nav-admin', '/admin'],
    ['Einstellungen', 'nav-settings', '/settings'],
  ]) {
    test(`${name} ist im dunklen Design frei von axe-Verstößen`, async ({ page }) => {
      await login(page)
      await page.locator(`[data-testid="${testId}"]`).click()
      await expect(page).toHaveURL(url)
      await expect(page.locator(`[data-testid="${testId}"]`)).toHaveAttribute('aria-current', 'page')
      // Sicherstellen, dass wirklich das dunkle Design geprüft wird.
      await expect(page.locator('html')).toHaveClass(/dark/)
      expect(await auditViolations(page)).toEqual([])
    })
  }

  // Die Links im Fließtext ("Noch kein Account? Registrieren") waren im
  // dunklen Design nur an der Farbe zu erkennen; deshalb sind sie unterstrichen.
  for (const [name, url] of [['Anmeldung', '/login'], ['Registrierung', '/register'], ['Passwort vergessen', '/forgot-password']]) {
    test(`${name} ist im dunklen Design frei von axe-Verstößen`, async ({ page }) => {
      await page.goto(url)
      await expect(page.getByLabel('E-Mail')).toBeVisible()
      await expect(page.locator('html')).toHaveClass(/dark/)
      expect(await auditViolations(page)).toEqual([])
    })
  }
})
