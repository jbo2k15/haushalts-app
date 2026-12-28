import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

// Die App hält das Anmelde-Token nur im Speicher und erneuert die Sitzung bei
// jedem Laden. Antwortet der Server dabei gar nicht (Funkloch) oder mit einem
// Serverfehler (etwa 502, solange ein Deploy läuft), sagt das nichts über die
// Sitzung. Früher landete man dann auf der Anmeldeseite. Jetzt steht ein
// Hinweis da, und die App versucht es von selbst wieder.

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
  await expect(page.getByRole('status')).not.toContainText('Noch keine Verbindung.')

  const button = page.getByRole('button', { name: 'Erneut versuchen' })
  await button.click()
  await expect(page.getByRole('status')).toContainText('Noch keine Verbindung.')
  expect(seen).toBe(2)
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
// einen Serverfehler. Die Ansicht meldet den Fehler, aber niemand wird zur
// Anmeldeseite geschickt; beim nächsten Versuch geht es weiter.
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
  await page.locator('[data-testid="nav-storage"]').click()
  await expect(page).toHaveURL('/storage')
  await expect.poll(() => refreshes).toBeGreaterThan(0)
  await page.waitForTimeout(1000)

  await expect(page).toHaveURL('/storage')
  await expect(page.locator('[data-testid="nav-storage"]')).toHaveAttribute('aria-current', 'page')
  await expect(hint(page)).toHaveCount(0)

  // Der Server ist wieder da: Ein Wechsel der Ansicht genügt.
  expired = false
  await page.unroute('**/api/auth/refresh')
  await home(page).click()
  await expect(home(page)).toHaveAttribute('aria-current', 'page')
  await expect(page).toHaveURL('/')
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
