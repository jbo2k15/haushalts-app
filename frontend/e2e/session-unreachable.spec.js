import { test, expect } from '@playwright/test'
import { login, EMAIL, PASSWORD } from './helpers.js'

// Die App hält das Anmelde-Token nur im Speicher und erneuert die Sitzung bei
// jedem Laden. Antwortet der Server dabei gar nicht (Funkloch) oder mit einem
// Serverfehler (etwa 502, solange ein Deploy läuft), sagt das nichts über die
// Sitzung. Früher landete man dann auf der Anmeldeseite. Jetzt steht ein
// Hinweis da, und die App versucht es von selbst wieder.

// Die Tests fangen Anfragen der Seite ab (page.route). Steuert der Service
// Worker die Seite schon, laufen Anfragen über ihn, und Playwright fängt sie
// dann nicht zuverlässig ab: Der Test sähe gelegentlich die echte Antwort.
// Der Service Worker spielt für das Geprüfte keine Rolle und bleibt hier aus.
test.use({ serviceWorkers: 'block' })

const badGateway = { status: 502, contentType: 'text/html', body: '<html><body>502 Bad Gateway</body></html>' }
const hint = page => page.getByRole('heading', { name: 'Server nicht erreichbar' })
const home = page => page.locator('[data-testid="nav-home"]')

test('zeigt beim Laden einen Hinweis statt der Anmeldeseite, wenn der Server mit einem Fehler antwortet', async ({ page }) => {
  await login(page)
  let seen = 0
  await page.route('**/api/auth/refresh', route => {
    seen += 1
    return seen === 1 ? route.fulfill(badGateway) : route.continue()
  })
  await page.goto('/')

  await expect(hint(page)).toBeVisible()
  await expect(page).toHaveURL('/')
  await expect(page).toHaveTitle('Server nicht erreichbar – Haushalt')
  await expect(page.getByRole('status')).toContainText('Warst du angemeldet, bleibst du es.')
  await expect(page.getByRole('status')).toContainText('Die App versucht es von selbst wieder.')
  // Die Navigation führt ohne Server nirgendwohin und fehlt deshalb.
  await expect(home(page)).toHaveCount(0)

  // Ohne Zutun: Sobald der Server wieder antwortet, steht die Aufgabenliste da.
  await expect(home(page)).toHaveAttribute('aria-current', 'page', { timeout: 20000 })
  await expect(hint(page)).toHaveCount(0)
  await expect(page).toHaveTitle('Aufgaben – Haushalt')
  expect(seen).toBe(2)
})

test('„Erneut versuchen“ fragt sofort nach und sagt, wenn es noch nicht geht', async ({ page }) => {
  await login(page)
  let seen = 0
  await page.route('**/api/auth/refresh', route => {
    seen += 1
    return seen <= 2 ? route.abort('internetdisconnected') : route.continue()
  })
  await page.goto('/')
  await expect(hint(page)).toBeVisible()
  await expect(page.getByRole('status')).not.toContainText('noch nicht erreichbar')
  await expect(page.getByRole('button', { name: 'Zur Anmeldung' })).toHaveCount(0)

  // Der Knopf wartet den Abstand nach Fehlversuchen nicht ab.
  const button = page.getByRole('button', { name: 'Erneut versuchen' })
  await button.click()
  await expect(page.getByRole('status')).toContainText('Der Server ist noch nicht erreichbar.')
  expect(seen).toBe(2)
  // Nach dem eigenen Fehlversuch gibt es auch einen Weg zur Anmeldung.
  await expect(page.getByRole('button', { name: 'Zur Anmeldung' })).toBeVisible()
  // Der Knopf bleibt bedienbar und behält den Fokus.
  await expect(button).toBeEnabled()
  await expect(button).toBeFocused()

  await button.click()
  await expect(home(page)).toHaveAttribute('aria-current', 'page')
  await expect(hint(page)).toHaveCount(0)
})

// Der Hinweis zur Anfragegrenze steht schon da, der Wiederversuch trifft auf
// einen Serverfehler: Das ist weiter keine Abmeldung.
test('bleibt in der Pause, wenn der Wiederversuch einen Serverfehler bekommt', async ({ page }) => {
  await login(page)
  let seen = 0
  await page.route('**/api/auth/refresh', route => {
    seen += 1
    if (seen === 1) {
      return route.fulfill({ status: 429, contentType: 'application/json', headers: { 'Retry-After': '5' }, body: JSON.stringify({ error: 'Zu viele Anfragen.' }) })
    }
    return seen === 2 ? route.fulfill(badGateway) : route.continue()
  })
  await page.goto('/')
  const paused = page.getByRole('heading', { name: 'Einen Moment bitte' })
  await expect(paused).toBeVisible()

  await expect.poll(() => seen, { timeout: 15000 }).toBe(2)
  await expect(paused).toBeVisible()
  await expect(page).toHaveURL('/')

  await expect(home(page)).toHaveAttribute('aria-current', 'page', { timeout: 30000 })
  expect(seen).toBe(3)
})

// Mitten in der Nutzung: Das Token ist abgelaufen, die Erneuerung trifft auf
// einen Serverfehler. Niemand wird zur Anmeldeseite geschickt. Der Vorrat zeigt
// statt eines endlosen Ladekreises eine Meldung mit „Erneut versuchen“.
test('schickt mitten in der Nutzung bei einem Serverfehler niemanden zur Anmeldeseite', async ({ page }) => {
  await login(page)
  let refreshes = 0
  await page.route('**/api/auth/refresh', route => {
    refreshes += 1
    return route.fulfill(badGateway)
  })
  let expired = true
  await page.route('**/api/storage/locations', route => {
    if (!expired) return route.continue()
    return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Token abgelaufen' }) })
  })
  const storage = page.locator('[data-testid="nav-storage"]')
  await storage.click()

  await expect(hint(page)).toBeVisible()
  await expect(page).toHaveURL('/storage')
  // Die Meldung steht in der Ansicht, nicht an ihrer Stelle: Die Navigation bleibt.
  await expect(storage).toHaveAttribute('aria-current', 'page')
  expect(refreshes).toBe(1)

  // Abfragen im Hintergrund fragen nicht im Sekundentakt nach: In den ersten
  // Sekunden nach dem Fehlversuch bleibt es bei der einen Erneuerung.
  await page.waitForTimeout(3000)
  expect(refreshes).toBe(1)

  // Der Server ist wieder da.
  expired = false
  await page.unroute('**/api/auth/refresh')
  await page.getByRole('button', { name: 'Erneut versuchen' }).click()
  await expect(hint(page)).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Vorrat', level: 1 })).toBeVisible()
})

// Auch diese Antworten sagen nichts über die Sitzung: eine Seite, die es nicht
// gibt, ein Zeitlimit unterwegs, eine Antwort ohne Token.
for (const [name, response] of [
  ['404', { status: 404, contentType: 'text/html', body: 'Not Found' }],
  ['408', { status: 408, contentType: 'text/html', body: 'Request Timeout' }],
  ['200 ohne Token', { status: 200, contentType: 'application/json', body: '{}' }],
  ['200 mit der Seite eines WLAN-Portals', { status: 200, contentType: 'text/html', body: '<html><body>Bitte anmelden</body></html>' }],
]) {
  test(`wertet ${name} bei der Erneuerung nicht als abgemeldet`, async ({ page }) => {
    await login(page)
    await page.route('**/api/auth/refresh', route => route.fulfill(response))
    await page.goto('/')
    await expect(hint(page)).toBeVisible()
    await expect(page).toHaveURL('/')
  })
}

// Bleibt eine Anfrage ohne Antwort, hängen sich alle weiteren Versuche an sie.
// Der Hinweis sagt dann, dass er gerade prüft, statt wie eingefroren zu wirken.
test('sagt bei einer hängenden Verbindung, dass geprüft wird', async ({ page }) => {
  await login(page)
  let seen = 0
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/auth/refresh', async route => {
    seen += 1
    if (seen === 1) return route.abort('internetdisconnected')
    if (seen === 2) await held
    return route.continue()
  })
  await page.goto('/')
  await expect(hint(page)).toBeVisible()

  const button = page.getByRole('button', { name: 'Erneut versuchen' })
  await button.click()
  await expect(page.getByRole('status')).toContainText('Verbindung wird geprüft …')
  // Ein zweiter Tipp löst keine zweite Anfrage aus.
  await button.click()
  await page.waitForTimeout(500)
  expect(seen).toBe(2)

  release()
  await expect(home(page)).toHaveAttribute('aria-current', 'page')
})

// Wird aus „nicht erreichbar“ die Anfragegrenze, steht ein anderer Knopf an
// derselben Stelle. Der Fokus geht auf die Überschrift, damit ein zweiter Tipp
// nicht versehentlich zur Anmeldung führt.
test('setzt den Fokus auf die Überschrift, wenn der Anlass des Hinweises wechselt', async ({ page }) => {
  await login(page)
  let seen = 0
  await page.route('**/api/auth/refresh', route => {
    seen += 1
    if (seen === 1) return route.abort('internetdisconnected')
    return route.fulfill({ status: 429, contentType: 'application/json', headers: { 'Retry-After': '600' }, body: JSON.stringify({ error: 'Zu viele Anfragen.' }) })
  })
  await page.goto('/')
  await expect(hint(page)).toBeVisible()
  await page.getByRole('button', { name: 'Erneut versuchen' }).focus()
  await page.keyboard.press('Enter')

  const paused = page.getByRole('heading', { name: 'Einen Moment bitte' })
  await expect(paused).toBeFocused()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  await expect(page).toHaveURL('/')
  await expect(paused).toBeVisible()
})

// Alle Tabs teilen sich ein Cookie, und jede Erneuerung tauscht es aus.
// Merken zwei Tabs im selben Moment, dass das Netz zurück ist, dürfen sie
// nicht gleichzeitig erneuern: Der zweite bekäme eine Absage, und die löschte
// das eben getauschte Cookie.
test('zwei Tabs behalten die Sitzung, wenn das Netz zurückkommt', async ({ page, context }) => {
  await login(page)
  let blocked = true
  const statuses = []
  await context.route('**/api/auth/refresh', route => (blocked ? route.abort('internetdisconnected') : route.continue()))
  context.on('response', res => { if (res.url().endsWith('/api/auth/refresh')) statuses.push(res.status()) })
  const second = await context.newPage()
  await Promise.all([page.goto('/'), second.goto('/')])
  await expect(hint(page)).toBeVisible()
  await expect(hint(second)).toBeVisible()

  blocked = false
  await Promise.all([page, second].map(tab => tab.evaluate(() => window.dispatchEvent(new Event('online')))))
  await expect(home(page)).toHaveAttribute('aria-current', 'page')
  await expect(home(second)).toHaveAttribute('aria-current', 'page')
  expect(statuses).toEqual([200, 200])

  // Die Sitzung hat das überlebt: Beide Tabs laden neu und bleiben angemeldet.
  await page.reload()
  await expect(home(page)).toHaveAttribute('aria-current', 'page')
  await second.reload()
  await expect(home(second)).toHaveAttribute('aria-current', 'page')
})

// Jemand meldet sich an, während die erste Erneuerung noch unterwegs ist.
// Bricht sie danach ab, gilt das der alten Sitzung: Über der neuen darf kein
// Hinweis erscheinen, und die Anmeldung wartet auch nicht auf sie.
test('eine späte, abgebrochene Erneuerung stört eine frische Anmeldung nicht', async ({ page }) => {
  let seen = 0
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/auth/refresh', async route => {
    seen += 1
    if (seen > 1) return route.continue()
    await held
    return route.abort('internetdisconnected')
  })
  await page.goto('/login')
  await page.getByLabel('E-Mail').fill(EMAIL)
  await page.getByLabel('Passwort').fill(PASSWORD)
  await page.getByRole('button', { name: 'Anmelden' }).click()
  await expect(page).toHaveURL('/')
  await expect(home(page)).toHaveAttribute('aria-current', 'page')

  release()
  await page.waitForTimeout(1500)
  await expect(home(page)).toHaveAttribute('aria-current', 'page')
  await expect(hint(page)).toHaveCount(0)
})

// Wer gar nicht angemeldet ist, sieht während der Störung denselben Hinweis.
// Antwortet der Server wieder, sagt er „keine Sitzung“, und es geht zur Anmeldung.
test('führt nach der Störung ohne Sitzung zur Anmeldeseite', async ({ page }) => {
  let seen = 0
  await page.route('**/api/auth/refresh', route => {
    seen += 1
    return seen === 1 ? route.fulfill(badGateway) : route.continue()
  })
  await page.goto('/')
  await expect(hint(page)).toBeVisible()

  await expect(page).toHaveURL('/login', { timeout: 20000 })
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible()
  await expect(page).toHaveTitle('Anmelden – Haushalt')
})
