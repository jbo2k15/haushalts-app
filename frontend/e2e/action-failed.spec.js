import { test, expect } from '@playwright/test'
import { EMAIL, PASSWORD, attachErrorCollector, login, openAdminSection } from './helpers.js'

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

// Alle Dateien teilen sich eine Datenbank. Bricht ein Test mittendrin ab,
// bliebe ein Haken stehen, an dem die Wiederholung scheiterte.
test.beforeEach(async ({ request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: { email: EMAIL, password: PASSWORD } })).json()
  const headers = { Authorization: `Bearer ${token}` }
  const tasks = await (await request.get('/api/tasks', { headers })).json()
  for (const t of tasks.daily) {
    if (t.skipped) await request.post(`/api/tasks/${t.id}/skip`, { headers, data: { skipped: false } })
    if (t.allowMultiple) for (let i = 0; i < (t.count ?? 0); i++) await request.post(`/api/tasks/${t.id}/uncomplete-last`, { headers, data: {} })
    else if (t.completed) await request.post(`/api/tasks/${t.id}/complete`, { headers, data: { completed: false } })
  }
})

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

// Wartet, bis ein Tipp ganz durch ist: Antwort (oder Fehler) der Aktion, dann
// das Nachladen der Liste, dann die Sperre gegen Doppeltipps (TaskRow.jsx).
// Der angezeigte Haken allein genügt nicht, er steht schon vorher da.
async function tapAndSettle(page, action, tap) {
  const isAction = r => new RegExp(`/api/tasks/[^/]+/${action}$`).test(new URL(r.url()).pathname)
  const isList = r => new URL(r.url()).pathname === '/api/tasks' && r.method() === 'GET'
  let done = false
  const settled = Promise.race(['requestfinished', 'requestfailed'].map(e => page.waitForEvent(e, r => { if (isAction(r)) done = true; return isAction(r) })))
  const listed = Promise.race(['requestfinished', 'requestfailed'].map(e => page.waitForEvent(e, r => done && isList(r))))
  settled.catch(() => {}); listed.catch(() => {})
  await tap()
  await settled
  await listed
  await page.waitForTimeout(500)
}

test('Abhaken: Meldung statt stummem Zurückspringen, der nächste Versuch räumt sie weg', async ({ page }) => {
  const errors = unhandled(page)
  await login(page)
  const row = task(page, 'E2E Test Task')
  await expect(row).toHaveAttribute('data-completed', 'false')

  let fail = true
  await page.route('**/api/tasks/*/complete', route => (fail ? route.abort('internetdisconnected') : route.continue()))
  await tapAndSettle(page, 'complete', () => row.click())
  await expect(alert(page)).toContainText('„E2E Test Task“ ließ sich nicht abhaken.')
  await expect(alert(page)).toContainText(UNREACHABLE)
  await expect(row).toHaveAttribute('data-completed', 'false')

  // Die Navigation darunter bleibt frei.
  const bar = await page.getByTestId('notice').boundingBox()
  const nav = await page.getByRole('navigation', { name: 'Hauptnavigation' }).boundingBox()
  expect(bar.y + bar.height).toBeLessThanOrEqual(nav.y)

  fail = false
  await tapAndSettle(page, 'complete', () => row.click())
  await expect(row).toHaveAttribute('data-completed', 'true')
  await expect(alert(page)).toBeEmpty()

  // Und zurück, mit eigenem Text.
  fail = true
  await tapAndSettle(page, 'complete', () => row.click())
  await expect(alert(page)).toContainText('Der Haken bei „E2E Test Task“ ließ sich nicht entfernen.')
  await expect(row).toHaveAttribute('data-completed', 'true')
  fail = false
  await tapAndSettle(page, 'complete', () => row.click())
  await expect(row).toHaveAttribute('data-completed', 'false')
  await expect(alert(page)).toBeEmpty()
  expect(errors).toEqual([])
})

// Wer zügig mehrere Aufgaben abhakt, soll erfahren, dass die erste gescheitert
// ist, auch wenn die zweite klappt.
test('Eine gelungene Aktion räumt die Meldung einer anderen nicht weg, mehrere stehen beieinander', async ({ page }) => {
  await login(page)
  const broken = new Set(['E2E Test Task', 'E2E Sort Task A'])
  const ids = {}
  await page.route('**/api/tasks', async route => {
    const response = await route.fetch()
    const body = await response.json()
    for (const t of body.daily) ids[t.id] = t.title
    return route.fulfill({ response, json: body })
  })
  await page.reload()
  await expect(task(page, 'E2E Test Task')).toBeVisible()
  await page.route('**/api/tasks/*/complete', route => {
    const id = new URL(route.request().url()).pathname.split('/')[3]
    return broken.has(ids[id]) ? route.abort('internetdisconnected') : route.continue()
  })
  await tapAndSettle(page, 'complete', () => task(page, 'E2E Test Task').click())
  await tapAndSettle(page, 'complete', () => task(page, 'E2E Sort Task B').click())
  await expect(task(page, 'E2E Sort Task B')).toHaveAttribute('data-completed', 'true')
  await expect(alert(page)).toContainText('„E2E Test Task“ ließ sich nicht abhaken.')

  await tapAndSettle(page, 'complete', () => task(page, 'E2E Sort Task A').click())
  await expect(alert(page)).toContainText('„E2E Test Task“ ließ sich nicht abhaken.')
  await expect(alert(page)).toContainText('„E2E Sort Task A“ ließ sich nicht abhaken.')
  // Derselbe Grund steht nur einmal da.
  expect((await alert(page).innerText()).split(UNREACHABLE).length - 1).toBe(1)

  // Mehr als zwei zählt die Leiste nur noch.
  broken.add('E2E Multi Task')
  await tapAndSettle(page, 'complete', () => task(page, 'E2E Multi Task').click())
  await expect(alert(page)).toContainText('„E2E Multi Task“ ließ sich nicht abhaken.')
  await expect(alert(page)).toContainText('Eine weitere Änderung hat auch nicht geklappt.')

  // Ausgangszustand wiederherstellen, auch für die anderen Testdateien.
  await tapAndSettle(page, 'complete', () => task(page, 'E2E Sort Task B').click())
  await expect(task(page, 'E2E Sort Task B')).toHaveAttribute('data-completed', 'false')
})

// Der Server hat gespeichert, nur die Antwort ging verloren. Dann stimmt die
// Meldung nicht und verleitete bei mehrfach erledigbaren Aufgaben zum
// Doppelzählen. Nach dem Nachladen ist sie weg.
test('Ging nur die Antwort verloren, bleibt keine falsche Meldung stehen', async ({ page }) => {
  await login(page)
  await page.route('**/api/tasks/*/complete', async route => {
    await route.fetch()
    return route.abort('connectionreset')
  })
  const multi = task(page, 'E2E Multi Task')
  await tapAndSettle(page, 'complete', () => multi.click())
  await expect(multi).toHaveAttribute('data-completed', 'true')
  await expect(alert(page)).toBeEmpty()
  await tapAndSettle(page, 'uncomplete-last', () => multi.getByTestId('undo-completion').click())
  await expect(multi).toHaveAttribute('data-completed', 'false')
})

test('nennt den Grund, den der Server angibt, und bei einem 502 den verständlichen Text', async ({ page }) => {
  await login(page)
  const row = task(page, 'E2E Multi Task')
  let answer = { status: 409, json: { error: 'Die Aufgabe ist gerade pausiert.' } }
  await page.route('**/api/tasks/*/complete', route => route.fulfill(answer))
  await tapAndSettle(page, 'complete', () => row.click())
  await expect(alert(page)).toContainText('„E2E Multi Task“ ließ sich nicht abhaken.')
  await expect(alert(page)).toContainText('Die Aufgabe ist gerade pausiert.')

  answer = badGateway
  await tapAndSettle(page, 'complete', () => row.click())
  await expect(alert(page)).toContainText(UNREACHABLE)
  await expect(alert(page)).not.toContainText('pausiert')

  // Ein unerwarteter Fehler des Backends kommt ohne Fachwort an.
  answer = { status: 500, json: { error: 'Interner Serverfehler' } }
  await tapAndSettle(page, 'complete', () => row.click())
  await expect(alert(page)).toContainText('Auf dem Server ist etwas schiefgegangen.')
  await expect(alert(page)).not.toContainText('Interner')
})

test('Die Meldung lässt sich schließen, der Fokus kehrt zurück, und sie bleibt nicht über den Wechsel der Ansicht', async ({ page }) => {
  await login(page)
  await page.route('**/api/tasks/*/complete', route => route.abort('internetdisconnected'))
  await page.route('**/api/tasks/*/skip', route => route.abort('internetdisconnected'))
  const row = task(page, 'E2E Test Task')
  const checkbox = row.getByTestId('task-toggle')
  await checkbox.focus()
  await tapAndSettle(page, 'complete', () => page.keyboard.press('Enter'))
  await expect(alert(page)).toContainText('„E2E Test Task“ ließ sich nicht abhaken.')
  // Die Meldung nimmt den Fokus nicht weg.
  await expect(checkbox).toBeFocused()

  await closeButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(alert(page)).toBeEmpty()
  await expect(closeButton(page)).toHaveCount(0)
  await expect(checkbox).toBeFocused()

  await tapAndSettle(page, 'skip', () => row.getByTestId('skip-task').click())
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

// Was inzwischen geklappt hat, darf nicht weiter als gescheitert dastehen.
test('Vorrat: gelungenes Speichern im Dialog und gelungenes Nachladen räumen die alte Meldung weg', async ({ page }) => {
  await login(page)
  const state = await mockStorage(page)
  await openStorage(page)
  await page.route('**/api/storage/items/*/adjust', route => route.abort('internetdisconnected'))
  const row = page.locator('[data-testid="storage-item-row"][data-item-name="Tomaten"]')
  await row.getByRole('button', { name: 'Menge erhöhen' }).click()
  await expect(alert(page)).toContainText('Die Menge von „Tomaten“ ließ sich nicht ändern.')

  await page.route('**/api/storage/items/art-1', route => {
    state.locations[0].categories[0].items[0].quantity = 8
    return route.fulfill({ json: { ok: true } })
  })
  await row.getByTestId('item-edit').click()
  await page.getByLabel('Menge', { exact: true }).fill('8')
  await page.getByRole('button', { name: 'Speichern' }).click()
  await expect(row.getByTestId('item-quantity')).toHaveText('8')
  await expect(alert(page)).toBeEmpty()
})

test('Das Kreuz lässt die Seite nicht springen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 500 })
  await login(page)
  const state = await mockStorage(page)
  state.locations[0].categories[1].items = Array.from({ length: 30 }, (_, i) => ({ id: `g-${i}`, name: `Getränk ${i}`, quantity: 5, unit: null, minQuantity: null }))
  await openStorage(page)
  await page.route('**/api/storage/items/*/adjust', route => route.abort('internetdisconnected'))
  await page.locator('[data-item-name="Tomaten"]').getByRole('button', { name: 'Menge erhöhen' }).click()
  await expect(alert(page)).toContainText('Tomaten')
  await page.evaluate(() => window.scrollTo(0, 900))
  await closeButton(page).click()
  await expect(alert(page)).toBeEmpty()
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(800)
})

// Die Anfrage läuft noch, während sich jemand abmeldet. Auf der Anmeldeseite
// haben Namen aus dem Haushalt nichts verloren.
test('Nach dem Abmelden erscheint keine verspätete Meldung', async ({ page }) => {
  await login(page)
  await mockStorage(page)
  await openStorage(page)
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/storage/items/*/adjust', async route => { await held; return route.abort('internetdisconnected') })
  const sent = page.waitForRequest('**/api/storage/items/*/adjust')
  await page.locator('[data-item-name="Tomaten"]').getByRole('button', { name: 'Menge erhöhen' }).click()
  await sent
  await page.getByTestId('nav-settings').click()
  await page.getByRole('button', { name: 'Abmelden' }).click()
  await expect(page).toHaveURL('/login')
  const failed = page.waitForEvent('requestfailed', r => r.url().endsWith('/adjust'))
  release()
  await failed
  await page.waitForTimeout(300)
  await expect(page.getByText('Tomaten')).toHaveCount(0)
})

// Bei schlechtem Netz kann das Nachladen lange dauern. Der Haken darf nicht
// neben der Meldung stehen bleiben, und der nächste Versuch muss durchgehen.
test('Abhaken: nach dem Fehlschlag wartet die Zeile nicht auf das Nachladen', async ({ page }) => {
  await login(page)
  const row = task(page, 'E2E Test Task')
  await expect(row).toBeVisible()
  let posts = 0
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/tasks/*/complete', route => (++posts === 1 ? route.abort('internetdisconnected') : route.continue()))
  let lists = 0
  await page.route('**/api/tasks', async route => {
    if (++lists > 1) return route.continue()
    await held
    return route.abort('internetdisconnected')
  })
  await row.click()
  await expect(alert(page)).toContainText('„E2E Test Task“ ließ sich nicht abhaken.')
  await expect(row).toHaveAttribute('data-completed', 'false')
  await page.waitForTimeout(500) // Sperre gegen Doppeltipps (TaskRow.jsx)
  await row.click()
  await expect.poll(() => posts).toBe(2)
  await expect(row).toHaveAttribute('data-completed', 'true')
  await expect(alert(page)).toBeEmpty()

  // Das alte Nachladen scheitert erst jetzt. Es holt den Haken nicht zurück.
  const fresh = page.waitForResponse(r => new URL(r.url()).pathname === '/api/tasks')
  release()
  await fresh
  await page.waitForTimeout(500)
  await expect(row).toHaveAttribute('data-completed', 'true')

  await tapAndSettle(page, 'complete', () => row.click())
  await expect(row).toHaveAttribute('data-completed', 'false')
})

// Der Hinweis "Verbindung unterbrochen" schöbe die Liste direkt nach dem Tipp
// nach unten, und der nächste träfe die falsche Aufgabe. Hier gelingt bewusst
// kein Tipp: Ein Haken änderte den Begrüßungssatz darüber, der je nach
// Tageszeit umbricht und die Liste ebenfalls verschiebt.
test('Abhaken: scheitert auch das Nachladen, verrutscht die Liste nicht', async ({ page }) => {
  await login(page)
  const row = task(page, 'E2E Test Task')
  await expect(row).toBeVisible()
  const top = (await row.boundingBox()).y
  await page.route('**/api/tasks/*/complete', route => route.abort('internetdisconnected'))
  await page.route('**/api/tasks', route => route.abort('internetdisconnected'))
  await tapAndSettle(page, 'complete', () => row.click())
  await expect(alert(page)).toContainText('„E2E Test Task“ ließ sich nicht abhaken.')
  expect((await row.boundingBox()).y).toBe(top)
})

// Mehrfach erledigbare Aufgaben zählen jeden Tipp. Solange unklar ist, ob der
// erste angekommen ist, darf der zweite nicht mitzählen.
test('Mehrfach erledigbar: verlorene Antwort und langsames Nachladen zählen nicht doppelt', async ({ page }) => {
  await login(page)
  const multi = task(page, 'E2E Multi Task')
  await expect(multi).toBeVisible()
  let posts = 0
  await page.route('**/api/tasks/*/complete', async route => { posts += 1; await route.fetch(); return route.abort('connectionreset') })
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/tasks', async route => { await held; return route.continue() })
  await multi.click()
  await expect(alert(page)).toContainText('„E2E Multi Task“ ließ sich nicht abhaken.')
  await expect(multi).toHaveAttribute('data-completed', 'false')
  await page.waitForTimeout(600)
  await multi.click()
  release()
  await expect(multi).toHaveAttribute('data-completed', 'true')
  await expect(alert(page)).toBeEmpty()
  await page.waitForTimeout(500)
  expect(posts).toBe(1)
  await tapAndSettle(page, 'uncomplete-last', () => multi.getByTestId('undo-completion').click())
  await expect(multi).toHaveAttribute('data-completed', 'false')
})

test('Vorrat: Plus scheitert, während der Dialog offen ist; Speichern ohne Menge verschweigt das nicht', async ({ page }) => {
  await login(page)
  await mockStorage(page)
  await openStorage(page)
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/storage/items/*/adjust', async route => { await held; return route.abort('internetdisconnected') })
  let sent = null
  await page.route('**/api/storage/items/art-1', route => { sent = route.request().postDataJSON(); return route.fulfill({ json: { ok: true } }) })
  const row = page.locator('[data-testid="storage-item-row"][data-item-name="Tomaten"]')
  await row.getByRole('button', { name: 'Menge erhöhen' }).click()
  await row.getByTestId('item-edit').click()
  await expect(page.getByLabel('Menge', { exact: true })).toHaveValue('6')
  release()
  await expect(alert(page)).toContainText('Die Menge von „Tomaten“ ließ sich nicht ändern.')
  await page.getByRole('button', { name: 'Speichern' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(sent.quantity).toBeUndefined()
  await expect(row.getByTestId('item-quantity')).toHaveText('5')
  await expect(alert(page)).toContainText('Die Menge von „Tomaten“ ließ sich nicht ändern.')
})

test('Vorrat: von zwei schnellen Tipps scheitert der zweite, und das wird gemeldet', async ({ page }) => {
  await login(page)
  const state = await mockStorage(page)
  await openStorage(page)
  let calls = 0
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/storage/items/*/adjust', async route => {
    if (++calls > 1) return route.abort('internetdisconnected')
    await held
    state.locations[0].categories[0].items[0].quantity = 6
    return route.fulfill({ json: { id: 'art-1', quantity: 6 } })
  })
  const row = page.locator('[data-testid="storage-item-row"][data-item-name="Tomaten"]')
  const plus = row.getByRole('button', { name: 'Menge erhöhen' })
  await plus.click()
  await expect.poll(() => calls).toBe(1)
  await plus.click()
  await expect(row.getByTestId('item-quantity')).toHaveText('7')
  const reloaded = page.waitForResponse(r => r.url().endsWith('/api/storage/locations'))
  release()
  await reloaded
  await expect(row.getByTestId('item-quantity')).toHaveText('6')
  await page.waitForTimeout(300)
  await expect(alert(page)).toContainText('Die Menge von „Tomaten“ ließ sich nicht ändern.')
})

// Der erste Tipp ist gespeichert, dann ist das Netz weg. Stünde wieder die
// Menge von vorher da, wiederholte man beide Tipps und zählte einen doppelt.
test('Vorrat: bricht das Netz nach dem ersten Tipp weg, bleibt der gespeicherte Bestand stehen', async ({ page }) => {
  await login(page)
  const state = await mockStorage(page)
  await openStorage(page)
  let calls = 0
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/storage/items/*/adjust', async route => {
    if (++calls > 1) return route.abort('internetdisconnected')
    await held
    return route.fulfill({ json: { id: 'art-1', quantity: 6 } })
  })
  let offline = true
  await page.route('**/api/storage/locations', route => (offline ? route.abort('internetdisconnected') : route.fallback()))
  const row = page.locator('[data-testid="storage-item-row"][data-item-name="Tomaten"]')
  const plus = row.getByRole('button', { name: 'Menge erhöhen' })
  await plus.click()
  await expect.poll(() => calls).toBe(1)
  await plus.click()
  await expect(row.getByTestId('item-quantity')).toHaveText('7')
  release()
  await expect(alert(page)).toContainText('Die Menge von „Tomaten“ ließ sich nicht ändern.')
  await expect(alert(page)).toContainText('Der Vorrat ließ sich nicht neu laden.')
  await page.waitForTimeout(300)
  await expect(row.getByTestId('item-quantity')).toHaveText('6')

  // Sobald der Server wieder antwortet, zählt allein sein Bestand.
  offline = false
  state.locations[0].categories[0].items[0].quantity = 4
  await page.getByTestId('shopping-list-row').waitFor()
  await page.route('**/api/storage/items/*/quantity', route => route.fulfill({ json: { ok: true } }))
  await page.getByTestId('shopping-list-row').click()
  await expect(row.getByTestId('item-quantity')).toHaveText('4')
})

// Eine ältere Meldung zu etwas anderem darf nicht verdecken, dass die Anzeige
// nach einer gespeicherten Änderung veraltet ist.
test('Vorrat: gescheitertes Nachladen meldet sich auch neben einer älteren Meldung', async ({ page }) => {
  await login(page)
  const state = await mockStorage(page)
  state.locations[0].categories[1].items = [{ id: 'art-2', name: 'Saft', quantity: 3, unit: null, minQuantity: null }]
  await openStorage(page)
  await page.route('**/api/storage/items/art-1/adjust', route => route.abort('internetdisconnected'))
  await page.route('**/api/storage/items/art-2/adjust', route => route.fulfill({ json: { id: 'art-2', quantity: 4 } }))
  const plus = name => page.locator(`[data-testid="storage-item-row"][data-item-name="${name}"]`).getByRole('button', { name: 'Menge erhöhen' })
  await plus('Tomaten').click()
  await expect(alert(page)).toContainText('Tomaten')
  await page.route('**/api/storage/locations', route => route.abort('internetdisconnected'))
  await plus('Saft').click()
  await expect(alert(page)).toContainText('Der Vorrat ließ sich nicht neu laden.')
  await expect(alert(page)).toContainText('Die Menge von „Tomaten“ ließ sich nicht ändern.')
})

test('Große Schrift und lange Namen: das Kreuz bleibt erreichbar, der Text scrollt', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await login(page)
  const state = await mockStorage(page)
  const long = n => `Artikel ${n} mit einem wirklich ausgesprochen langen Namen, der gekürzt wird`
  state.locations[0].categories[0].items = [1, 2, 3].map(n => ({ id: `art-${n}`, name: long(n), quantity: 5, unit: null, minQuantity: null }))
  await openStorage(page)
  await page.evaluate(() => { document.documentElement.style.fontSize = '150%' })
  await page.route('**/api/storage/items/*/adjust', route => route.abort('internetdisconnected'))
  for (const n of [1, 2, 3]) {
    await page.locator(`[data-testid="storage-item-row"][data-item-name="${long(n)}"]`).getByRole('button', { name: 'Menge erhöhen' }).click()
    await expect(alert(page)).toContainText(`Artikel ${n} mit`)
  }
  await expect(closeButton(page)).toBeInViewport({ ratio: 1 })
  const text = page.getByRole('group', { name: 'Text der Meldung' })
  await expect(text).toHaveAttribute('tabindex', '0')
  expect((await page.getByTestId('notice').boundingBox()).height).toBeLessThan(330)
  await closeButton(page).click()
  await expect(alert(page)).toBeEmpty()
  await expect(text).toHaveCount(0)
})

// Zwei Züge schnell nacheinander. Der zweite wartet auf den ersten; scheitert
// der, zählt nur noch, ob der zweite ankommt: Er enthält die ganze Reihenfolge.
for (const second of ['gelingt', 'scheitert']) {
  test(`Verwaltung: erster Zug beim Sortieren scheitert, der zweite ${second}`, async ({ page }) => {
    await login(page)
    await page.getByTestId('nav-admin').click()
    let saved = null
    await page.route('**/api/tasks/admin', async route => {
      if (route.request().method() !== 'GET') return route.fallback()
      const response = await route.fetch()
      const tasks = await response.json()
      return route.fulfill({ response, json: saved ? saved.map(id => tasks.find(t => t.id === id)) : tasks })
    })
    let calls = 0
    let release
    const held = new Promise(resolve => { release = resolve })
    await page.route('**/api/tasks/admin/reorder', async route => {
      calls += 1
      if (calls === 1) { await held; return route.abort('internetdisconnected') }
      if (second === 'scheitert') return route.abort('internetdisconnected')
      saved = route.request().postDataJSON().orderedIds
      return route.fulfill({ json: { ok: true } })
    })
    await page.getByTestId('sort-start').click()
    const handles = page.getByTestId('drag-handle')
    const order = () => page.getByTestId('sortable-task').evaluateAll(els => els.map(el => el.dataset.taskTitle))
    const before = await order()
    async function moveDown(index) {
      await handles.nth(index).focus()
      for (const key of ['Space', 'ArrowDown', 'Space']) { await page.keyboard.press(key); await page.waitForTimeout(250) }
    }
    const [a, b, c, ...rest] = before
    await moveDown(0)
    await expect.poll(order).toEqual([b, a, c, ...rest])
    await moveDown(1)
    await expect.poll(order).toEqual([b, c, a, ...rest])
    expect(calls).toBe(1)

    release()
    await expect.poll(() => calls).toBe(2)
    if (second === 'gelingt') {
      await page.waitForTimeout(500)
      await expect.poll(order).toEqual([b, c, a, ...rest])
      await expect(alert(page)).toBeEmpty()
    } else {
      await expect(alert(page)).toContainText('Die neue Reihenfolge ließ sich nicht speichern.')
      await expect.poll(order).toEqual(before)
    }
  })
}

test('Passwort vergessen verspricht keinen Link, wenn die Anfrage nicht durchkam', async ({ page }) => {
  await page.goto('/forgot-password')
  let fail = true
  await page.route('**/api/auth/forgot-password', route => (fail ? route.abort('internetdisconnected') : route.fulfill({ json: { message: 'ok' } })))
  await page.getByLabel('E-Mail').fill('kim@example.com')
  await page.getByRole('button', { name: 'Link senden' }).click()
  await expect(page.getByRole('alert')).toHaveText(UNREACHABLE)
  await expect(page.getByText('hast du einen Link')).toHaveCount(0)
  await expect(page.getByLabel('E-Mail')).toHaveValue('kim@example.com')
  fail = false
  await page.getByRole('button', { name: 'Link senden' }).click()
  await expect(page.getByText('hast du einen Link')).toBeVisible()
})

test('Vorrat: die neue Reihenfolge der Kategorien ist sofort zu sehen', async ({ page }) => {
  await login(page)
  const state = await mockStorage(page)
  await openStorage(page)
  let fail = false
  let release = () => {}
  await page.route('**/api/storage/locations/*/categories/reorder', async route => {
    // Der Server lässt sich Zeit; die Ansicht darf nicht darauf warten.
    await new Promise(resolve => { release = resolve })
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
  const reloaded = page.waitForResponse(r => r.url().endsWith('/api/storage/locations'))
  release()
  await reloaded
  await expect.poll(names).toEqual(['Kategorie Getränke verschieben', 'Kategorie Konserven verschieben'])

  // Scheitert das Speichern, steht wieder die gespeicherte Reihenfolge da.
  fail = true
  await moveFirstDown()
  await expect.poll(names).toEqual(['Kategorie Konserven verschieben', 'Kategorie Getränke verschieben'])
  release()
  await expect(alert(page)).toContainText('Die neue Reihenfolge ließ sich nicht speichern.')
  await expect.poll(names).toEqual(['Kategorie Getränke verschieben', 'Kategorie Konserven verschieben'])
})

// Der Dialog hält den Fokus und verdeckt die Seite. Der Fehler steht deshalb
// im Dialog, nicht dahinter.
test('Orte verwalten zeigt einen Fehler im Dialog und behält die Eingabe', async ({ page }) => {
  const errors = unhandled(page)
  await page.setViewportSize({ width: 360, height: 740 })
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
  // Am schmalen Handy war der Dialog hier zu breit und schnitt links Text ab.
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)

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
