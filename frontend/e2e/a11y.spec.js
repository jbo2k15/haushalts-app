import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { login, expandAdminSection, openAdminSection, showWeatherAsConfigured } from './helpers.js'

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
  // Felder sind sonst nicht abgedeckt. Der Fokus springt ins erste Feld.
  const openForm = page.getByRole('button', { name: '+ Neue Aufgabe' })
  await openForm.click()
  await expect(page.locator('#task-title')).toBeFocused()
  expect(await auditViolations(page)).toEqual([])

  // "Wie oft?" ist eine echte Auswahlgruppe: Pfeiltasten wechseln den Typ.
  await page.getByRole('radio', { name: 'Täglich' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio', { name: 'Wöchentlich' })).toBeChecked()
  // Zurück per Tipp auf die Beschriftung (der Radio-Knopf selbst ist nur für
  // Tastatur und Screenreader da).
  await page.locator('label', { hasText: 'Täglich' }).click()
  await expect(page.getByRole('radio', { name: 'Täglich' })).toBeChecked()

  // "Mehr Optionen" aufklappen: Die Felder dahinter gehören zum Audit.
  const more = page.getByRole('button', { name: /^Mehr Optionen/ })
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await more.click()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByLabel('Entfällt bei Regen')).toBeVisible()
  expect(await auditViolations(page)).toEqual([])

  // Abbrechen schließt das Formular und gibt den Fokus an den Knopf zurück.
  await page.getByRole('button', { name: 'Abbrechen' }).click()
  await expect(page.locator('#task-title')).toHaveCount(0)
  await expect(openForm).toBeFocused()

  // Aufklappbare Zeile "Alle Aufgaben pausieren".
  await expandAdminSection(page, 'global-pause')
  await expect(page.getByRole('button', { name: 'Pause starten' })).toBeVisible()
  expect(await auditViolations(page)).toEqual([])
})

test('Verwaltung: Aufgabe bearbeiten und Rückfrage beim Löschen, Fokus kehrt zurück', async ({ page }) => {
  await login(page)
  await page.locator('[data-testid="nav-admin"]').click()

  // Ein Tipp (hier: Enter) auf die Zeile öffnet das Bearbeiten.
  const row = page.locator('[data-testid="sortable-task"][data-task-title="E2E Test Task"]')
  const editButton = row.getByTestId('task-edit')
  await editButton.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Aufgabe bearbeiten' })
  await expect(dialog).toBeVisible()
  expect(await auditViolations(page)).toEqual([])

  // Löschen fragt nach. Escape schließt nur die Rückfrage, nicht auch den
  // Dialog darunter, und der Fokus liegt wieder auf "Aufgabe löschen".
  const deleteButton = dialog.getByRole('button', { name: 'Aufgabe löschen' })
  // Rot beschriftet, aber nicht gefüllt (war zeitweise schwarz).
  await expect(deleteButton).toHaveClass(/text-danger/)
  await expect(deleteButton).not.toHaveClass(/text-ink/)
  await deleteButton.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('confirm-dialog-confirm')).toBeVisible()
  expect(await auditViolations(page)).toEqual([])
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('confirm-dialog-confirm')).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(deleteButton).toBeFocused()

  // Das zweite Escape schließt den Dialog; der Fokus liegt wieder auf der Zeile.
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(editButton).toBeFocused()
  await expect(row).toBeVisible()
})

test('Verwaltung: Reiter per Tastatur, Haushalt und Anbindungen ohne Verstoß', async ({ page }) => {
  await login(page)
  await page.locator('[data-testid="nav-admin"]').click()

  // Reiter nach WAI-ARIA: Pfeiltaste wechselt und nimmt den Fokus mit.
  const tabs = page.getByRole('tablist', { name: 'Bereiche der Verwaltung' })
  await tabs.getByRole('tab', { name: 'Aufgaben' }).focus()
  await page.keyboard.press('ArrowRight')
  const household = tabs.getByRole('tab', { name: 'Haushalt' })
  await expect(household).toHaveAttribute('aria-selected', 'true')
  await expect(household).toBeFocused()
  await expect(page).toHaveURL(/\/admin\?tab=haushalt$/)
  await expect(page.getByRole('tabpanel', { name: 'Haushalt' })).toBeVisible()
  expect(await auditViolations(page)).toEqual([])

  // Jeden Abschnitt einmal öffnen; es ist immer höchstens einer offen.
  // Dialog für eine Person: per Tastatur öffnen, prüfen, mit Escape schließen;
  // der Fokus liegt danach wieder auf der Zeile.
  await expandAdminSection(page, 'personen')
  const personRow = page.locator('[data-testid="user-row"][data-user-email="e2e-plain@example.com"]')
  await personRow.focus()
  await page.keyboard.press('Enter')
  const personDialog = page.getByRole('dialog', { name: 'E2E Plain User' })
  await expect(personDialog).toBeVisible()
  await expect(personDialog).toBeFocused()
  // Der Schalter ist 44 x 44 px antippbar, auch wenn die Bahn schmaler aussieht.
  const access = await personDialog.getByRole('switch', { name: 'Darf sich anmelden' }).boundingBox()
  expect(Math.min(access.width, access.height)).toBeGreaterThanOrEqual(44)
  expect(await auditViolations(page)).toEqual([])
  await page.keyboard.press('Escape')
  await expect(personDialog).toHaveCount(0)
  await expect(personRow).toBeFocused()
  await page.locator('#personen-header').click()

  for (const id of ['personen', 'erinnerungszeiten', 'fairness']) {
    await expandAdminSection(page, id)
    await expect(page.locator('[data-testid^="disclosure-"] > h2 > button[aria-expanded="true"]')).toHaveCount(1)
    await expect(page.locator(`#${id}-panel`)).toBeVisible()
    expect(await auditViolations(page)).toEqual([])
  }

  await page.keyboard.press('Escape') // kein Dialog offen: darf nichts tun
  await household.focus()
  await page.keyboard.press('End')
  await expect(tabs.getByRole('tab', { name: 'Anbindungen' })).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(/\/admin\?tab=anbindungen$/)
  expect(await auditViolations(page)).toEqual([])
  for (const id of ['wetter', 'abfallkalender', 'dienstplan', 'display', 'export']) {
    await expandAdminSection(page, id)
    await expect(page.locator(`#${id}-panel`)).toBeVisible()
    expect(await auditViolations(page)).toEqual([])
  }
})

// Das Feld für die Regenschwelle gibt es nur mit hinterlegtem Standort, den
// das E2E-Backend nicht hat; deshalb ein eigener Eintrag, auch mit Fehlermeldung.
async function auditWeatherThreshold(page) {
  await showWeatherAsConfigured(page)
  await login(page)
  await openAdminSection(page, 'anbindungen', 'wetter')
  const input = page.getByLabel('Aufgaben entfallen ab')
  await expect(input).not.toHaveValue('')
  await expect(input).toHaveAccessibleDescription(/mm Regen seit Mitternacht/)
  expect(await auditViolations(page)).toEqual([])
  const box = await input.boundingBox()
  expect(box.height).toBeGreaterThanOrEqual(44)
  const button = await page.locator('[data-testid="weather-threshold-save"]').boundingBox()
  expect(button.height).toBeGreaterThanOrEqual(44)

  await input.fill('80')
  await input.press('Enter')
  await expect(page.getByRole('alert')).toHaveText('Die Regenmenge muss zwischen 0,5 und 50 mm liegen.')
  await expect(input).toHaveAccessibleDescription(/Die Regenmenge muss zwischen/)
  expect(await auditViolations(page)).toEqual([])
}

test('Verwaltung: Regenschwelle ist frei von axe-Verstößen, auch mit Fehlermeldung', async ({ page }) => {
  await auditWeatherThreshold(page)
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

  // In der Zeile steht nur "Bearbeiten"; Löschen liegt im Bearbeiten.
  await expect(manageDialog.getByRole('button', { name: /löschen/i })).toHaveCount(0)
  await page.getByRole('button', { name: 'A11y-Testort bearbeiten' }).click()
  await expect(page.getByLabel('Name des Lagerorts')).toBeVisible()
  await expect(manageDialog.getByRole('button', { name: 'A11y-Testort löschen' })).toBeVisible()
  expect(await auditViolations(page)).toEqual([])

  // Abbrechen verwirft die Eingabe und schließt das Formular.
  await page.getByLabel('Name des Lagerorts').fill('A11y-Verworfen')
  await manageDialog.getByRole('button', { name: 'Abbrechen' }).click()
  await expect(page.getByLabel('Name des Lagerorts')).toHaveCount(0)
  await expect(manageDialog.getByText('A11y-Testort')).toBeVisible()
  await expect(manageDialog.getByText('A11y-Verworfen')).toHaveCount(0)

  // Modal schließen - der neu angelegte Ort ist automatisch aktiv, die
  // Kategorie-Verwaltung passiert auf der Hauptseite, nicht im Modal.
  await page.getByRole('button', { name: 'Schließen' }).click()

  await page.getByRole('button', { name: '+ Kategorie' }).click()
  await page.getByPlaceholder('Name der Kategorie').fill('A11y-Testkategorie')
  await page.getByRole('button', { name: 'Anlegen' }).click()
  await expect(page.getByText('A11y-Testkategorie')).toBeVisible()
  expect(await auditViolations(page)).toEqual([])

  // Kategorie bearbeiten: Löschen liegt nur hier, abgesetzt von "OK";
  // Abbrechen verwirft die Eingabe.
  await expect(page.getByRole('button', { name: 'A11y-Testkategorie löschen' })).toHaveCount(0)
  await page.getByRole('button', { name: 'A11y-Testkategorie bearbeiten' }).click()
  await expect(page.getByRole('button', { name: 'A11y-Testkategorie löschen' })).toBeVisible()
  expect(await auditViolations(page)).toEqual([])
  await page.getByLabel('Name der Kategorie').fill('A11y-Verworfen')
  await page.getByRole('button', { name: 'Abbrechen' }).click()
  await expect(page.getByLabel('Name der Kategorie')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'A11y-Testkategorie' })).toBeVisible()

  // Aufräumen: sonst bleibt der Testort für nachfolgende Storage-Tests im
  // selben Testlauf bestehen und macht z. B. "+ Kategorie" mehrdeutig.
  await page.getByRole('button', { name: 'Orte verwalten' }).click()
  await manageDialog.getByRole('button', { name: 'A11y-Testort bearbeiten' }).click()
  await manageDialog.getByRole('button', { name: 'A11y-Testort löschen' }).click()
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

  // Löschen liegt im Dialog, nicht in der Zeile. Die Rückfrage liegt über dem
  // Dialog: Escape schließt nur sie, und der Fokus liegt wieder auf dem Knopf.
  await expect(itemRow.getByRole('button', { name: /löschen/i })).toHaveCount(0)
  await page.keyboard.press('Enter')
  const itemDialog = page.getByRole('dialog', { name: 'Artikel bearbeiten' })
  const deleteButton = itemDialog.getByRole('button', { name: 'Artikel löschen' })
  await deleteButton.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('confirm-dialog-confirm')).toBeVisible()
  expect(await auditViolations(page)).toEqual([])
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('confirm-dialog-confirm')).toHaveCount(0)
  await expect(itemDialog).toBeVisible()
  await expect(deleteButton).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(itemDialog).toHaveCount(0)
  await expect(nameButton).toBeFocused()

  // Aufräumen, damit die Storage-Tests danach ihren gewohnten Zustand finden.
  await page.getByRole('button', { name: 'Orte verwalten' }).click()
  await manageDialog.getByRole('button', { name: 'A11y-Vorratsort bearbeiten' }).click()
  await manageDialog.getByRole('button', { name: 'A11y-Vorratsort löschen' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await expect(page.getByText('A11y-Vorratsort')).toHaveCount(0)
})

// Kleinste Schrift je Seite. DESIGN.md: Nebentext 13 px, Navigation 12 px,
// kleiner wird nichts gesetzt. Gemessen wird sichtbarer Text außerhalb von
// Bildern (die Illustration im Kopf hat eine eigene Beschriftung).
async function smallestFontSize(page) {
  return page.evaluate(() => {
    let min = Infinity
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue
      const el = node.parentElement
      if (!el || el.closest('svg') || !el.checkVisibility()) continue
      min = Math.min(min, parseFloat(getComputedStyle(el).fontSize))
    }
    return min
  })
}

test('Jede Seite hat einen eigenen Titel und keine Schrift unter 12 px', async ({ page }) => {
  await page.goto('/login')
  await expect(page).toHaveTitle('Anmelden – Haushalt')
  await login(page)
  for (const [testId, title] of [
    ['nav-home', 'Aufgaben – Haushalt'],
    ['nav-storage', 'Vorrat – Haushalt'],
    ['nav-hall-of-fame', 'Ruhmeshalle – Haushalt'],
    ['nav-admin', 'Verwaltung – Haushalt'],
    ['nav-settings', 'Einstellungen – Haushalt'],
  ]) {
    await page.locator(`[data-testid="${testId}"]`).click()
    await expect(page).toHaveTitle(title)
    await expect(page.locator(`[data-testid="${testId}"]`)).toHaveAttribute('aria-current', 'page')
    expect(await smallestFontSize(page), title).toBeGreaterThanOrEqual(12)
  }
  // Navigation 12 px, Nebentext 13 px.
  await expect(page.locator('[data-testid="nav-settings"]')).toHaveCSS('font-size', '12px')
  await expect(page.locator('main p.text-xs').first()).toHaveCSS('font-size', '13px')
})

test('Die Navigation passt auch bei 360 px Breite und 130 % Zoom ohne seitliches Scrollen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await login(page)
  // Ohne Zoom: 12 px auch auf dem schmalen Gerät.
  await expect(page.locator('[data-testid="nav-settings"]')).toHaveCSS('font-size', '12px')
  await page.evaluate(() => localStorage.setItem('zoom', '130'))
  await page.goto('/settings')
  await expect(page.locator('html')).toHaveCSS('font-size', '20.8px')
  await expect(page.locator('[data-testid="nav-settings"]')).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBe(0)
  // Alle fünf Wörter der Navigation sind ganz zu lesen, keines ist gekürzt.
  const cut = await page.locator('nav[aria-label="Hauptnavigation"] button span').evaluateAll(els => els.filter(el => el.scrollWidth > el.clientWidth).map(el => el.textContent))
  expect(cut).toEqual([])
  await page.evaluate(() => localStorage.removeItem('zoom'))
})

// Sortieren mit der Tastatur (dnd-kit): Leertaste nimmt auf, Pfeil bewegt,
// Leertaste legt ab. dnd-kit hängt seine Tastenbehandlung erst nach dem
// Aufnehmen an und rechnet die Zielposition nach dem Bewegen neu; ohne kurze
// Pausen überholen die Tastendrücke das.
async function moveWithKeyboard(page, arrowKey) {
  await page.keyboard.press('Space')
  await page.waitForTimeout(200)
  await page.keyboard.press(arrowKey)
  await page.waitForTimeout(200)
  await page.keyboard.press('Space')
}

test('Vorrat: Griffe erscheinen erst nach „Reihenfolge ändern“, Sortieren per Tastatur', async ({ page }) => {
  await login(page)
  await page.locator('[data-testid="nav-storage"]').click()
  await expect(page.getByRole('heading', { name: 'Vorrat' })).toBeVisible()

  // Zwei Orte, eine Kategorie, zwei Artikel.
  await page.getByRole('button', { name: /^(\+ Lagerort anlegen|Orte verwalten)$/ }).click()
  const manageDialog = page.getByRole('dialog', { name: 'Orte verwalten' })
  for (const name of ['A11y-Sortierort', 'A11y-Zweitort']) {
    await page.getByRole('button', { name: '+ Lagerort', exact: true }).click()
    await page.getByPlaceholder('Name des Lagerorts').fill(name)
    await page.getByRole('button', { name: 'Anlegen', exact: true }).click()
    await expect(manageDialog.getByText(name)).toBeVisible()
  }

  // Orte: Griffe erst nach "Sortieren"; dann kein Bearbeiten und kein Anlegen.
  await expect(manageDialog.locator('[data-testid="location-drag-handle"]')).toHaveCount(0)
  const sortToggle = manageDialog.locator('[data-testid="locations-sort-toggle"]')
  await sortToggle.click()
  await expect(sortToggle).toHaveText('Fertig')
  await expect(manageDialog.locator('[data-testid="location-drag-handle"]')).toHaveCount(2)
  await expect(manageDialog.getByRole('button', { name: /bearbeiten$/ })).toHaveCount(0)
  await expect(manageDialog.getByRole('button', { name: '+ Lagerort', exact: true })).toHaveCount(0)
  expect(await auditViolations(page)).toEqual([])
  await sortToggle.click()
  await expect(manageDialog.locator('[data-testid="location-drag-handle"]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Schließen' }).click()

  await page.getByRole('button', { name: 'A11y-Sortierort', exact: true }).click()
  await page.getByRole('button', { name: '+ Kategorie' }).click()
  await page.getByPlaceholder('Name der Kategorie').fill('A11y-Reihe')
  await page.getByRole('button', { name: 'Anlegen' }).click()
  // Mit einem Artikel gibt es nichts zu sortieren.
  await page.getByRole('button', { name: '+ Artikel' }).click()
  await page.getByLabel('Name').fill('A11y-Erster')
  await page.getByRole('button', { name: 'Speichern' }).click()
  await expect(page.locator('[data-testid="storage-item-row"]')).toHaveCount(1)
  await expect(page.locator('[data-testid="arrange-start"]')).toHaveCount(0)
  await page.getByRole('button', { name: '+ Artikel' }).click()
  await page.getByLabel('Name').fill('A11y-Zweiter')
  await page.getByRole('button', { name: 'Speichern' }).click()
  const names = () => page.locator('[data-testid="storage-item-row"]').evaluateAll(els => els.map(el => el.getAttribute('data-item-name')))
  await expect.poll(names).toEqual(['A11y-Erster', 'A11y-Zweiter'])

  // Alltag: keine Griffe, Plus und Minus sind da.
  await expect(page.locator('[data-testid="item-drag-handle"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="category-drag-handle"]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'A11y-Erster: Menge erhöhen' })).toBeVisible()

  // Sortieren ein: große Griffe, sonst nichts in der Zeile; Fokus auf "Fertig".
  const arrange = page.locator('[data-testid="arrange-start"]')
  await arrange.click()
  await expect(page.locator('[data-testid="sort-done"]')).toBeFocused()
  await expect(page.locator('[data-testid="item-drag-handle"]')).toHaveCount(2)
  await expect(page.locator('[data-testid="category-drag-handle"]')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /Menge erhöhen/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '+ Artikel' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '+ Kategorie' })).toHaveCount(0)
  const size = await page.locator('[data-testid="item-drag-handle"]').first().boundingBox()
  expect(size.width).toBeGreaterThanOrEqual(44)
  expect(size.height).toBeGreaterThanOrEqual(44)
  expect(await auditViolations(page)).toEqual([])

  // Mit der Tastatur: Leertaste nimmt auf, Pfeil bewegt, Leertaste legt ab.
  const reordered = page.waitForResponse(r => r.url().includes('/items/reorder') && r.request().method() === 'POST')
  await page.locator('[data-testid="storage-item-row"][data-item-name="A11y-Zweiter"] [data-testid="item-drag-handle"]').focus()
  await moveWithKeyboard(page, 'ArrowUp')
  await reordered
  await expect.poll(names).toEqual(['A11y-Zweiter', 'A11y-Erster'])

  // "Was ist aufzufüllen" beendet das Sortieren; zurück im Alltag ohne Griffe.
  await page.getByRole('button', { name: 'Was ist aufzufüllen' }).click()
  await expect(page.locator('[data-testid="sort-banner"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="arrange-start"]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Meine Sortierung' }).click()
  await expect(page.locator('[data-testid="item-drag-handle"]')).toHaveCount(0)
  await arrange.click()
  await page.locator('[data-testid="sort-done"]').click()
  await expect(arrange).toBeFocused()

  // Die Reihenfolge ist gespeichert.
  await page.reload()
  await expect.poll(names).toEqual(['A11y-Zweiter', 'A11y-Erster'])

  // Aufräumen.
  await page.getByRole('button', { name: 'Orte verwalten' }).click()
  for (const name of ['A11y-Sortierort', 'A11y-Zweitort']) {
    await manageDialog.getByRole('button', { name: `${name} bearbeiten` }).click()
    await manageDialog.getByRole('button', { name: `${name} löschen` }).click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(manageDialog.getByText(name)).toHaveCount(0)
  }
})

test('Verwaltung: Sortieren der Aufgaben per Tastatur, ohne Verstoß', async ({ page }) => {
  await login(page)
  await page.locator('[data-testid="nav-admin"]').click()
  const titles = () => page.locator('[data-testid="sortable-task"][data-task-title^="E2E "]').evaluateAll(els => els.map(el => el.getAttribute('data-task-title')))
  await expect(page.locator('[data-testid="sortable-task"]').first()).toBeVisible()
  const before = await titles()
  expect(before.length).toBeGreaterThan(1)

  const start = page.locator('[data-testid="sort-start"]').first()
  await start.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-testid="sort-done"]')).toBeFocused()
  // Solange sortiert wird: kein Anlegen, kein Pausieren, kein Bearbeiten.
  await expect(page.getByRole('button', { name: '+ Neue Aufgabe' })).toHaveCount(0)
  await expect(page.locator('#global-pause-header')).toHaveCount(0)
  await expect(page.locator('[data-testid="task-edit"]')).toHaveCount(0)
  expect(await auditViolations(page)).toEqual([])

  // Erste Aufgabe eine Zeile nach unten und wieder zurück.
  const handle = page.locator(`[data-testid="sortable-task"][data-task-title="${before[0]}"] [data-testid="drag-handle"]`)
  for (const key of ['ArrowDown', 'ArrowUp']) {
    const saved = page.waitForResponse(r => r.url().includes('/tasks/admin/reorder') && r.request().method() === 'POST')
    await handle.focus()
    await moveWithKeyboard(page, key)
    await saved
    if (key === 'ArrowDown') await expect.poll(titles).toEqual([before[1], before[0], ...before.slice(2)])
  }
  await expect.poll(titles).toEqual(before)

  await page.keyboard.press('Tab') // weg vom Griff
  await page.locator('[data-testid="sort-done"]').click()
  await expect(start).toBeFocused()
  // Reiterwechsel beendet das Sortieren.
  await start.click()
  await page.getByRole('tab', { name: 'Haushalt' }).click()
  await page.getByRole('tab', { name: 'Aufgaben' }).click()
  await expect(page.locator('[data-testid="sort-banner"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="task-edit"]').first()).toBeVisible()
})

// Hinweis, wenn die Sitzungserneuerung an der Anfragegrenze hängt (429): steht
// an der Stelle der eigentlichen Ansicht. Das Verhalten prüft
// session-pause.spec.js; hier geht es um die Bedienbarkeit.
async function showSessionPaused(page) {
  await login(page)
  await page.route('**/api/auth/refresh', route => route.fulfill({
    status: 429, contentType: 'application/json', headers: { 'Retry-After': '600' },
    body: JSON.stringify({ error: 'Zu viele Anfragen. Bitte warte 15 Minuten.' }),
  }))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Einen Moment bitte' })).toBeVisible()
}

// Hinweis, wenn der Server beim Öffnen der App nicht zu erreichen ist: gleiche
// Stelle, anderer Text und ein Knopf, der es sofort noch einmal versucht. Das
// Verhalten prüft session-unreachable.spec.js.
async function showServerUnreachable(page) {
  await login(page)
  await page.route('**/api/auth/refresh', route => route.abort('internetdisconnected'))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Server nicht erreichbar' })).toBeVisible()
}

// Ohne Service Worker, weil Playwright Anfragen sonst nicht zuverlässig
// abfängt (siehe session-unreachable.spec.js).
test.describe('Hinweise zur Sitzung', () => {
  test.use({ serviceWorkers: 'block' })

  test('Hinweis bei pausierter Sitzung ist frei von axe-Verstößen und per Tastatur bedienbar', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    await showSessionPaused(page)
    expect(await auditViolations(page)).toEqual([])
    await expect(page).toHaveTitle('Einen Moment bitte – Haushalt')
    // Bei 360 px Breite scrollt nichts seitlich.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    // Der eine Knopf ist mit der Tastatur erreichbar und groß genug zum Antippen.
    const button = page.getByRole('button', { name: 'Stattdessen neu anmelden' })
    await page.keyboard.press('Tab')
    await expect(button).toBeFocused()
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44)
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL('/login')
  })

  test('Hinweis bei nicht erreichbarem Server ist frei von axe-Verstößen und per Tastatur bedienbar', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    await showServerUnreachable(page)
    expect(await auditViolations(page)).toEqual([])
    await expect(page).toHaveTitle('Server nicht erreichbar – Haushalt')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    const button = page.getByRole('button', { name: 'Erneut versuchen' })
    await page.keyboard.press('Tab')
    await expect(button).toBeFocused()
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44)
    // Der Versuch scheitert hier weiter; der Hinweis sagt das, der Fokus bleibt.
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toContainText('Der Server ist noch nicht erreichbar.')
    await expect(button).toBeFocused()
    // Jetzt steht auch der zweite, ruhige Knopf da.
    await expect(page.getByRole('button', { name: 'Zur Anmeldung' })).toBeVisible()
    expect(await auditViolations(page)).toEqual([])
  })

  test.describe('dunkles Design', () => {
    test.use({ colorScheme: 'dark' })

    test('Hinweis bei pausierter Sitzung ist im dunklen Design frei von axe-Verstößen', async ({ page }) => {
      await showSessionPaused(page)
      await expect(page.locator('html')).toHaveClass(/dark/)
      expect(await auditViolations(page)).toEqual([])
    })

    test('Hinweis bei nicht erreichbarem Server ist im dunklen Design frei von axe-Verstößen', async ({ page }) => {
      await showServerUnreachable(page)
      await expect(page.locator('html')).toHaveClass(/dark/)
      expect(await auditViolations(page)).toEqual([])
    })
  })
})

// Vorrat, wenn schon das erste Laden scheitert: Meldung mit „Erneut versuchen“
// in der Ansicht, die Navigation bleibt. Ohne Service Worker, weil Playwright
// Anfragen sonst nicht zuverlässig abfängt (siehe session-unreachable.spec.js).
async function showStorageUnreachable(page) {
  await login(page)
  await page.route('**/api/storage/locations', route => route.abort('internetdisconnected'))
  await page.locator('[data-testid="nav-storage"]').click()
  await expect(page.getByRole('heading', { name: 'Server nicht erreichbar' })).toBeVisible()
}

test.describe('Vorrat ohne Server', () => {
  test.use({ serviceWorkers: 'block' })

  test('ist frei von axe-Verstößen und per Tastatur bedienbar', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    await showStorageUnreachable(page)
    expect(await auditViolations(page)).toEqual([])
    const button = page.getByRole('button', { name: 'Erneut versuchen' })
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44)
    await button.focus()
    await expect(button).toBeFocused()
  })

  test.describe('dunkles Design', () => {
    test.use({ colorScheme: 'dark' })

    test('ist im dunklen Design frei von axe-Verstößen', async ({ page }) => {
      await showStorageUnreachable(page)
      await expect(page.locator('html')).toHaveClass(/dark/)
      expect(await auditViolations(page)).toEqual([])
    })
  })
})

// Meldung, wenn eine Alltagsaktion scheitert. Das Verhalten prüft
// action-failed.spec.js. Ohne Service Worker, siehe dort.
async function showFailedAction(page) {
  await login(page)
  await page.route('**/api/tasks/*/complete', route => route.abort('internetdisconnected'))
  await page.locator('[data-testid="task-row"][data-task-title="E2E Test Task"]').click()
  await expect(page.getByTestId('notice')).toContainText('ließ sich nicht abhaken.')
}

test.describe('Meldung bei gescheiterter Aktion', () => {
  test.use({ serviceWorkers: 'block' })

  test('ist frei von axe-Verstößen, passt auf 360 px und ist groß genug zum Schließen', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    await showFailedAction(page)
    expect(await auditViolations(page)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    const box = await page.getByRole('button', { name: 'Meldung schließen' }).boundingBox()
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
  })

  // Große Schrift auf kleinem Bildschirm: Der Text scrollt in sich und muss
  // dann auch per Tastatur erreichbar sein.
  test('ist auch frei von axe-Verstößen, wenn der Text scrollt', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 400 })
    await showFailedAction(page)
    await page.evaluate(() => { document.documentElement.style.fontSize = '150%' })
    for (const title of ['E2E Sort Task A', 'E2E Sort Task B']) {
      await page.locator(`[data-testid="task-row"][data-task-title="${title}"]`).click()
      await expect(page.getByTestId('notice')).toContainText(title)
    }
    const text = page.getByRole('group', { name: 'Text der Meldung' })
    await text.focus()
    await expect(text).toBeFocused()
    expect(await auditViolations(page)).toEqual([])
  })

  test('steht in „Orte verwalten“ im Dialog, ebenfalls ohne axe-Verstöße', async ({ page }) => {
    await login(page)
    await page.locator('[data-testid="nav-storage"]').click()
    await page.route('**/api/storage/locations', route => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.fallback()))
    await page.getByRole('button', { name: /Lagerort anlegen|Orte verwalten/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Orte verwalten' })
    await dialog.getByRole('button', { name: '+ Lagerort' }).click()
    await dialog.getByPlaceholder('Name des Lagerorts').fill('Dachboden')
    await dialog.getByRole('button', { name: 'Anlegen' }).click()
    await expect(dialog.getByRole('alert')).toContainText('„Dachboden“ ließ sich nicht anlegen.')
    // Das Feld selbst hat bisher nur einen Platzhalter als Namen; axe lässt das gelten.
    expect(await auditViolations(page)).toEqual([])
  })

  test.describe('dunkles Design', () => {
    test.use({ colorScheme: 'dark' })

    test('ist auch im dunklen Design frei von axe-Verstößen', async ({ page }) => {
      await showFailedAction(page)
      await expect(page.locator('html')).toHaveClass(/dark/)
      expect(await auditViolations(page)).toEqual([])
    })
  })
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

  // Die Reiter Haushalt und Anbindungen mit je einem offenen Abschnitt und das
  // Aufgabenformular mit offenen Optionen: neue Flächen, andere Kontraste.
  test('Verwaltung: Formular, Haushalt und Anbindungen sind im dunklen Design frei von axe-Verstößen', async ({ page }) => {
    await login(page)
    await page.goto('/admin')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await page.getByRole('button', { name: '+ Neue Aufgabe' }).click()
    await page.getByRole('button', { name: /^Mehr Optionen/ }).click()
    await expect(page.getByLabel('Entfällt bei Regen')).toBeVisible()
    expect(await auditViolations(page)).toEqual([])

    await page.getByRole('tab', { name: 'Haushalt' }).click()
    await expandAdminSection(page, 'personen')
    expect(await auditViolations(page)).toEqual([])
    await expandAdminSection(page, 'erinnerungszeiten')
    expect(await auditViolations(page)).toEqual([])

    await page.getByRole('tab', { name: 'Anbindungen' }).click()
    await expandAdminSection(page, 'abfallkalender')
    expect(await auditViolations(page)).toEqual([])
    await expandAdminSection(page, 'export')
    expect(await auditViolations(page)).toEqual([])
  })

  test('Verwaltung: Regenschwelle ist im dunklen Design frei von axe-Verstößen', async ({ page }) => {
    await auditWeatherThreshold(page)
    await expect(page.locator('html')).toHaveClass(/dark/)
  })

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
