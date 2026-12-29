import { test, expect } from '@playwright/test'
import { attachErrorCollector, login, openAdminSection } from './helpers.js'

// Scheitert eine Alltagsaktion, springt die Anzeige zurück. Früher geschah das
// stumm und sah aus, als hätte man nicht richtig getippt. Jetzt steht eine
// kurze Meldung über der Navigation: was nicht geklappt hat und warum.

// Ohne Service Worker, weil Playwright Anfragen sonst nicht zuverlässig
// abfängt (siehe session-unreachable.spec.js).
test.use({ serviceWorkers: 'block' })

const UNREACHABLE = 'Der Server ist gerade nicht erreichbar.'
const badGateway = { status: 502, contentType: 'text/html', body: '<html><body>502 Bad Gateway</body></html>' }
const alert = page => page.getByTestId('notice').locator('[aria-live]')
const closeButton = page => page.getByRole('button', { name: 'Meldung schließen' })
const task = (page, title) => page.locator(`[data-testid="task-row"][data-task-title="${title}"]`)

// Unbehandelte Fehler im Hintergrund waren Teil des alten Problems.
function unhandled(page) {
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  return errors
}

// Vorrat aus dem Test statt aus der Datenbank: Andere Dateien erwarten dort
// einen leeren Vorrat. `state` lässt sich im Test verändern.
async function mockStorage(page) {
  const state = {
    locations: [{
      id: 'ort-1', name: 'Keller', categories: [
        { id: 'kat-1', name: 'Konserven', defaultMinQuantity: 1, items: [{ id: 'art-1', name: 'Tomaten', quantity: 5, unit: 'Dosen', minQuantity: null }] },
        { id: 'kat-2', name: 'Getränke', defaultMinQuantity: 1, items: [] },
      ],
    }],
    lowStock: [{ id: 'art-9', name: 'Salz', locationName: 'Keller', minQuantity: 1 }],
  }
  await page.route('**/api/storage/locations', route => (route.request().method() === 'GET' ? route.fulfill({ json: state.locations }) : route.fallback()))
  await page.route('**/api/storage/autocomplete', route => route.fulfill({ json: { itemNames: [], categoryNames: [] } }))
  await page.route('**/api/storage/low-stock', route => route.fulfill({ json: state.lowStock }))
  return state
}

async function openStorage(page) {
  await page.getByTestId('nav-storage').click()
  await expect(page.getByRole('heading', { name: 'Vorrat', level: 1 })).toBeVisible()
}

test('Abhaken: Meldung statt stummem Zurückspringen, der nächste Versuch räumt sie weg', async ({ page }) => {
  const errors = unhandled(page)
  await login(page)
  const row = task(page, 'E2E Test Task')
  await expect(row).toHaveAttribute('data-completed', 'false')

  let fail = true
  await page.route('**/api/tasks/*/complete', route => (fail ? route.abort('internetdisconnected') : route.continue()))
  await row.click()
  await expect(alert(page)).toContainText('„E2E Test Task“ ließ sich nicht abhaken.')
  await expect(alert(page)).toContainText(UNREACHABLE)
  await expect(row).toHaveAttribute('data-completed', 'false')

  // Die Navigation darunter bleibt frei.
  const bar = await page.getByTestId('notice').boundingBox()
  const nav = await page.getByRole('navigation', { name: 'Hauptnavigation' }).boundingBox()
  expect(bar.y + bar.height).toBeLessThanOrEqual(nav.y)

  await page.waitForTimeout(500) // Sperre gegen Doppeltipps, siehe TaskRow.jsx
  fail = false
  await row.click()
  await expect(row).toHaveAttribute('data-completed', 'true')
  await expect(alert(page)).toBeEmpty()

  // Und zurück, mit eigenem Text.
  await page.waitForTimeout(500)
  fail = true
  await row.click()
  await expect(alert(page)).toContainText('Der Haken bei „E2E Test Task“ ließ sich nicht entfernen.')
  await expect(row).toHaveAttribute('data-completed', 'true')
  await page.waitForTimeout(500)
  fail = false
  await row.click()
  await expect(row).toHaveAttribute('data-completed', 'false')
  expect(errors).toEqual([])
})

test('nennt den Grund, den der Server angibt, und bei einem 502 den verständlichen Text', async ({ page }) => {
  await login(page)
  const row = task(page, 'E2E Multi Task')
  let answer = { status: 409, json: { error: 'Die Aufgabe ist gerade pausiert.' } }
  await page.route('**/api/tasks/*/complete', route => route.fulfill(answer))
  await row.click()
  await expect(alert(page)).toContainText('„E2E Multi Task“ ließ sich nicht abhaken.')
  await expect(alert(page)).toContainText('Die Aufgabe ist gerade pausiert.')

  await page.waitForTimeout(500)
  answer = badGateway
  await row.click()
  await expect(alert(page)).toContainText(UNREACHABLE)
  await expect(alert(page)).not.toContainText('pausiert')
})

test('Die Meldung lässt sich schließen, der Fokus kehrt zurück, und sie bleibt nicht über den Wechsel der Ansicht', async ({ page }) => {
  await login(page)
  await page.route('**/api/tasks/*/complete', route => route.abort('internetdisconnected'))
  await page.route('**/api/tasks/*/skip', route => route.abort('internetdisconnected'))
  const row = task(page, 'E2E Test Task')
  const checkbox = row.getByTestId('task-toggle')
  await checkbox.focus()
  await page.keyboard.press('Enter')
  await expect(alert(page)).toContainText('„E2E Test Task“ ließ sich nicht abhaken.')
  // Die Meldung nimmt den Fokus nicht weg.
  await expect(checkbox).toBeFocused()

  await closeButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(alert(page)).toBeEmpty()
  await expect(closeButton(page)).toHaveCount(0)
  await expect(checkbox).toBeFocused()

  await page.waitForTimeout(500)
  await row.getByTestId('skip-task').click()
  await expect(alert(page)).toContainText('„E2E Test Task“ ließ sich nicht überspringen.')
  await page.getByTestId('nav-settings').click()
  await expect(page).toHaveURL('/settings')
  await expect(alert(page)).toBeEmpty()
})

test('Vorrat: Menge, Einkaufsliste und Kategorie melden einen Fehler, Eingaben bleiben stehen', async ({ page }) => {
  const errors = unhandled(page)
  await login(page)
  await mockStorage(page)
  await openStorage(page)
  for (const path of ['items/*/adjust', 'items/*/quantity', 'locations/*/categories']) {
    await page.route(`**/api/storage/${path}`, route => route.abort('internetdisconnected'))
  }

  const row = page.locator('[data-testid="storage-item-row"][data-item-name="Tomaten"]')
  await row.getByRole('button', { name: 'Menge erhöhen' }).click()
  await expect(row.getByTestId('item-quantity')).toHaveText('6')
  await expect(alert(page)).toContainText('Die Menge von „Tomaten“ ließ sich nicht ändern.')
  await expect(row.getByTestId('item-quantity')).toHaveText('5')

  await page.getByTestId('shopping-list-row').click()
  await expect(alert(page)).toContainText('„Salz“ ließ sich nicht als eingekauft markieren.')
  await expect(page.getByTestId('shopping-list-row')).toHaveCount(1)

  await page.getByRole('button', { name: '+ Kategorie' }).click()
  const input = page.getByPlaceholder('Name der Kategorie')
  await input.fill('Backen')
  await page.getByRole('button', { name: 'Anlegen' }).click()
  await expect(alert(page)).toContainText('Die Kategorie „Backen“ ließ sich nicht anlegen.')
  await expect(input).toHaveValue('Backen')
  expect(errors).toEqual([])
})

// Die Änderung ist gespeichert, nur das Nachladen scheitert. Dann darf die App
// nicht behaupten, die Änderung selbst sei gescheitert.
test('Vorrat: gespeicherte Änderung mit gescheitertem Nachladen wird nicht als Fehler der Änderung gemeldet', async ({ page }) => {
  await login(page)
  await mockStorage(page)
  await openStorage(page)
  await page.route('**/api/storage/items/*/quantity', route => route.fulfill({ json: { ok: true } }))
  await page.route('**/api/storage/locations', route => route.abort('internetdisconnected'))
  await page.getByTestId('shopping-list-row').click()
  await expect(alert(page)).toContainText('Der Vorrat ließ sich nicht neu laden.')
  await expect(alert(page)).not.toContainText('Salz')
})

test('Vorrat: die neue Reihenfolge der Kategorien ist sofort zu sehen', async ({ page }) => {
  await login(page)
  const state = await mockStorage(page)
  await openStorage(page)
  let fail = false
  await page.route('**/api/storage/locations/*/categories/reorder', route => {
    if (fail) return route.abort('internetdisconnected')
    const { orderedIds } = route.request().postDataJSON()
    const [location] = state.locations
    state.locations = [{ ...location, categories: orderedIds.map(id => location.categories.find(c => c.id === id)) }]
    return route.fulfill({ json: { ok: true } })
  })
  await page.getByTestId('arrange-start').click()
  const handles = page.getByTestId('category-drag-handle')
  const names = () => handles.evaluateAll(els => els.map(el => el.getAttribute('aria-label')))
  await expect.poll(names).toEqual(['Kategorie Konserven verschieben', 'Kategorie Getränke verschieben'])

  async function moveFirstDown() {
    await handles.first().focus()
    await page.keyboard.press('Space')
    await page.waitForTimeout(200)
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(200)
    await page.keyboard.press('Space')
  }
  await moveFirstDown()
  await expect.poll(names).toEqual(['Kategorie Getränke verschieben', 'Kategorie Konserven verschieben'])

  // Scheitert das Speichern, steht wieder die gespeicherte Reihenfolge da.
  fail = true
  await moveFirstDown()
  await expect(alert(page)).toContainText('Die neue Reihenfolge ließ sich nicht speichern.')
  await expect.poll(names).toEqual(['Kategorie Getränke verschieben', 'Kategorie Konserven verschieben'])
})

// Der Dialog hält den Fokus und verdeckt die Seite. Der Fehler steht deshalb
// im Dialog, nicht dahinter.
test('Orte verwalten zeigt einen Fehler im Dialog und behält die Eingabe', async ({ page }) => {
  const errors = unhandled(page)
  await login(page)
  await mockStorage(page)
  await openStorage(page)
  await page.getByRole('button', { name: /Orte verwalten/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Orte verwalten' })
  await page.route('**/api/storage/locations', route => (route.request().method() === 'POST' ? route.fulfill(badGateway) : route.fallback()))
  await page.route('**/api/storage/locations/ort-1', route => route.abort('internetdisconnected'))

  await dialog.getByRole('button', { name: '+ Lagerort' }).click()
  await dialog.getByPlaceholder('Name des Lagerorts').fill('Dachboden')
  await dialog.getByRole('button', { name: 'Anlegen' }).click()
  await expect(dialog.getByRole('alert')).toHaveText(`„Dachboden“ ließ sich nicht anlegen. ${UNREACHABLE}`)
  await expect(dialog.getByPlaceholder('Name des Lagerorts')).toHaveValue('Dachboden')

  await dialog.getByRole('button', { name: 'Keller bearbeiten' }).click()
  await dialog.getByLabel('Name des Lagerorts').fill('Vorratskeller')
  await dialog.getByRole('button', { name: 'OK' }).click()
  await expect(dialog.getByRole('alert')).toContainText('„Keller“ ließ sich nicht umbenennen.')
  await expect(dialog.getByLabel('Name des Lagerorts')).toHaveValue('Vorratskeller')
  await expect(alert(page)).toBeEmpty()
  expect(errors).toEqual([])
})

test('Einstellungen: ein Schalter, der nicht umschaltet, sagt warum', async ({ page }) => {
  await login(page)
  await page.getByTestId('nav-settings').click()
  await page.route('**/api/users/me/*', route => route.abort('internetdisconnected'))
  const vacation = page.getByRole('switch', { name: 'Urlaubsmodus aktivieren' })
  await vacation.click()
  await expect(alert(page)).toContainText('Der Urlaubsmodus ließ sich nicht einschalten.')
  await expect(alert(page)).toContainText(UNREACHABLE)
  await expect(vacation).toHaveAttribute('aria-checked', 'false')
})

test('Verwaltung: gescheiterter Import meldet sich, dieselbe Datei geht danach noch einmal', async ({ page }) => {
  const errors = attachErrorCollector(page)
  await login(page)
  await openAdminSection(page, 'anbindungen', 'export')
  let posts = 0
  await page.route('**/api/tasks/admin/import', route => {
    posts += 1
    return posts === 1 ? route.fulfill({ status: 400, json: { error: 'Die Datei enthält keine Aufgaben.' } }) : route.fulfill({ json: { message: '0 Aufgaben importiert' } })
  })
  const file = { name: 'aufgaben.json', mimeType: 'application/json', buffer: Buffer.from('[]') }
  const input = page.locator('input[type="file"]')
  await input.setInputFiles(file)
  await expect(page.getByText('Die Aufgaben ließen sich nicht importieren. Die Datei enthält keine Aufgaben.')).toBeVisible()
  await page.keyboard.press('Escape')
  expect(await input.evaluate(el => el.files.length)).toBe(0)
  await input.setInputFiles(file)
  await expect(page.getByText('0 Aufgaben importiert')).toBeVisible()
  expect(errors.filter(e => !e.includes('400'))).toEqual([])
})
