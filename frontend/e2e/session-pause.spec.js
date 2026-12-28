import { test, expect } from '@playwright/test'
import { login, EMAIL, PASSWORD } from './helpers.js'

// Die Sitzungserneuerung hat eine Anfragegrenze je IP. Ist sie erreicht,
// antwortet der Server mit 429, die Sitzung besteht aber weiter. Früher sprang
// die App dann zur Anmeldeseite. Jetzt wartet sie mit einem Hinweis und macht
// von selbst weiter. Die 429 wird hier nachgestellt, weil die Grenzen im
// Testbetrieb aus sind.

// Die Tests fangen Anfragen der Seite ab (page.route). Steuert der Service
// Worker die Seite schon, laufen Anfragen über ihn, und Playwright fängt sie
// dann nicht zuverlässig ab: Der Test sähe gelegentlich die echte Antwort.
// Der Service Worker spielt für das Geprüfte keine Rolle und bleibt hier aus.
test.use({ serviceWorkers: 'block' })

const pausedBody = JSON.stringify({ error: 'Zu viele Anfragen. Bitte warte 15 Minuten.' })

// Beantwortet die nächsten `times` Erneuerungen mit 429, alle weiteren echt.
async function throttleRefresh(page, { times = Infinity, retryAfter }) {
  let seen = 0
  await page.route('**/api/auth/refresh', route => {
    seen += 1
    if (seen > times) return route.continue()
    return route.fulfill({ status: 429, contentType: 'application/json', headers: { 'Retry-After': String(retryAfter) }, body: pausedBody })
  })
  return () => seen
}

const hint = page => page.getByRole('heading', { name: 'Einen Moment bitte' })

test('zeigt beim Laden einen Hinweis statt der Anmeldeseite und macht von selbst weiter', async ({ page }) => {
  await login(page)
  await throttleRefresh(page, { times: 1, retryAfter: 6 })
  await page.goto('/')

  await expect(hint(page)).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Warst du angemeldet, bleibst du es.')
  await expect(page.getByRole('status')).toContainText('Gleich geht es von selbst weiter.')
  // Beim Laden war nichts unterwegs, das verloren gehen könnte.
  await expect(page.getByRole('status')).not.toContainText('Hast du gerade etwas geändert')
  await expect(page).toHaveURL('/')
  await expect(page).toHaveTitle('Einen Moment bitte – Haushalt')
  // Die Navigation führt während der Pause nirgendwohin und fehlt deshalb.
  await expect(page.locator('[data-testid="nav-home"]')).toHaveCount(0)

  // Ohne Zutun: Nach der genannten Zeit steht wieder die Aufgabenliste da.
  await expect(page.locator('[data-testid="nav-home"]')).toHaveAttribute('aria-current', 'page', { timeout: 20000 })
  await expect(hint(page)).toHaveCount(0)
  await expect(page).toHaveTitle('Aufgaben – Haushalt')
})

test('nennt bei längerer Pause die Uhrzeit und fragt in der Pause nicht weiter nach', async ({ page }) => {
  await login(page)
  const count = await throttleRefresh(page, { retryAfter: 600 })
  await page.goto('/')

  await expect(hint(page)).toBeVisible()
  await expect(page.getByRole('status')).toContainText(/Um \d{2}:\d{2} Uhr geht es von selbst weiter\./)
  // Auch der Wechsel der Ansicht löst keine weitere Erneuerung aus.
  await page.goto('/storage')
  await expect(hint(page)).toBeVisible()
  await page.waitForTimeout(1500)
  // Je Laden der Seite genau ein Versuch (zwei Ladevorgänge), keine Schleife.
  expect(count()).toBe(2)
})

test('lässt während der Pause eine neue Anmeldung zu', async ({ page }) => {
  await login(page)
  await throttleRefresh(page, { retryAfter: 600 })
  await page.goto('/')
  await expect(hint(page)).toBeVisible()

  await page.getByRole('button', { name: 'Stattdessen neu anmelden' }).click()
  await expect(page).toHaveURL('/login')
  await page.getByLabel('E-Mail').fill(EMAIL)
  await page.getByLabel('Passwort').fill(PASSWORD)
  await page.getByRole('button', { name: 'Anmelden' }).click()

  await expect(page).toHaveURL('/')
  await expect(page.locator('[data-testid="nav-home"]')).toHaveAttribute('aria-current', 'page')
  await expect(hint(page)).toHaveCount(0)
})

// Mitten in der Nutzung: Das Anmelde-Token ist abgelaufen (401), die
// Erneuerung hängt an der Grenze. Auch dann kein Sprung zur Anmeldeseite.
test('zeigt den Hinweis auch, wenn die Pause mitten in der Nutzung eintritt', async ({ page }) => {
  await login(page)
  await throttleRefresh(page, { retryAfter: 600 })
  // Nur die Anfrage, die erst die Vorrats-Seite stellt: Die Startseite fragt
  // selbst nach dem Vorrat (Hinweis auf Knappes) und löste die Pause sonst
  // schon aus, bevor der Test die Seite wechselt.
  await page.route('**/api/storage/locations', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Token abgelaufen' }) }))

  await page.locator('[data-testid="nav-storage"]').click()

  await expect(hint(page)).toBeVisible()
  await expect(page).toHaveURL('/storage')
  await expect(page).toHaveTitle('Einen Moment bitte – Haushalt')
  // Die Ansicht, die den Fokus hatte, ist weg; er steht jetzt auf dem Hinweis.
  await expect(hint(page)).toBeFocused()
  // Was gerade unterwegs war, holt die App nicht nach; der Hinweis sagt das.
  await expect(page.getByRole('status')).toContainText('Hast du gerade etwas geändert, sieh danach kurz nach, ob es gespeichert ist.')

  // Auch „Zurück“ ändert nichts daran, was zu sehen ist, also auch nicht den Titel.
  await page.goBack()
  await expect(page).toHaveURL('/')
  await expect(hint(page)).toBeVisible()
  await expect(page).toHaveTitle('Einen Moment bitte – Haushalt')
})

// Der Server zählt, bevor er die Sitzung prüft. Wer gar nicht angemeldet ist,
// sieht an der Grenze denselben Hinweis; er darf ihm nichts Falsches sagen und
// muss zur Anmeldung führen. Die Anmeldeseite selbst bleibt erreichbar.
test('verspricht einem nicht angemeldeten Besuch keine Anmeldung und lässt die Anmeldeseite frei', async ({ page }) => {
  await throttleRefresh(page, { retryAfter: 600 })
  await page.goto('/')
  await expect(hint(page)).toBeVisible()
  await expect(page.getByRole('status')).not.toContainText('Du bleibst angemeldet')
  await expect(page.getByRole('status')).toContainText('Warst du angemeldet, bleibst du es.')

  await page.getByRole('button', { name: 'Stattdessen neu anmelden' }).click()
  await expect(page).toHaveURL('/login')

  await page.goto('/login')
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible()
  await expect(hint(page)).toHaveCount(0)
  await expect(page).toHaveTitle('Anmelden – Haushalt')
})

// Nach Ablauf kann die Grenze noch stehen (jemand anderes im Haushalt hat sie
// weiter gefüllt). Dann wartet die App noch einmal, ohne Schleife.
test('wartet erneut, wenn der Server nach Ablauf noch nicht annimmt', async ({ page }) => {
  await login(page)
  const count = await throttleRefresh(page, { times: 2, retryAfter: 5 })
  await page.goto('/')
  await expect(hint(page)).toBeVisible()

  await expect.poll(count, { timeout: 15000 }).toBe(2)
  await expect(hint(page)).toBeVisible()
  await expect(page.locator('[data-testid="nav-home"]')).toHaveAttribute('aria-current', 'page', { timeout: 20000 })
  expect(count()).toBe(3)
})

// Handy wacht auf, der überfällige Wiederversuch läuft, das WLAN steht noch
// nicht: Die Anfrage scheitert ohne Antwort. Früher blieb der Hinweis dann für
// immer stehen, weil niemand einen neuen Versuch plante.
test('versucht es weiter, wenn der Wiederversuch am Netz scheitert', async ({ page }) => {
  await login(page)
  let seen = 0
  await page.route('**/api/auth/refresh', route => {
    seen += 1
    if (seen === 1) return route.fulfill({ status: 429, contentType: 'application/json', headers: { 'Retry-After': '5' }, body: pausedBody })
    if (seen === 2) return route.abort('internetdisconnected')
    return route.continue()
  })
  await page.goto('/')
  await expect(hint(page)).toBeVisible()

  await expect(page.locator('[data-testid="nav-home"]')).toHaveAttribute('aria-current', 'page', { timeout: 30000 })
  await expect(hint(page)).toHaveCount(0)
  expect(seen).toBe(3)
})

// Nennt der Server keine Zeit, wartet die App eine Minute. Die Uhr des Browsers
// wird hier gestellt, damit der Test nicht selbst eine Minute dauert.
test('wartet eine Minute, wenn der Server keine Zeit nennt', async ({ page }) => {
  await login(page)
  let seen = 0
  await page.route('**/api/auth/refresh', route => {
    seen += 1
    if (seen > 1) return route.continue()
    return route.fulfill({ status: 429, contentType: 'application/json', body: pausedBody })
  })
  await page.clock.install()
  await page.goto('/')
  await expect(hint(page)).toBeVisible()

  await page.clock.fastForward(55 * 1000)
  await expect(hint(page)).toBeVisible()
  expect(seen).toBe(1)

  await page.clock.fastForward(10 * 1000)
  await expect(page.locator('[data-testid="nav-home"]')).toHaveAttribute('aria-current', 'page')
  expect(seen).toBe(2)
})

// Stellt jemand die Geräteuhr zurück, darf die Pause nicht länger dauern als
// vom Server genannt, und schon gar nicht für immer.
test('macht auch weiter, wenn die Geräteuhr während der Pause zurückgestellt wird', async ({ page }) => {
  await login(page)
  await throttleRefresh(page, { times: 1, retryAfter: 5 })
  await page.goto('/')
  await expect(hint(page)).toBeVisible()
  await page.evaluate(() => {
    const real = Date.now.bind(Date)
    Date.now = () => real() - 60 * 60 * 1000
  })

  await expect(page.locator('[data-testid="nav-home"]')).toHaveAttribute('aria-current', 'page', { timeout: 20000 })
})

// Der Wiederversuch läuft auch auf der Anmeldeseite weiter. Kommt seine
// Antwort erst nach einer neuen Anmeldung und lautet „keine Sitzung“, gilt sie
// der alten Sitzung und darf die neue nicht aufheben.
test('eine späte Antwort der alten Erneuerung hebt eine frische Anmeldung nicht auf', async ({ page }) => {
  await login(page)
  let seen = 0
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/auth/refresh', async route => {
    seen += 1
    if (seen === 1) return route.fulfill({ status: 429, contentType: 'application/json', headers: { 'Retry-After': '5' }, body: pausedBody })
    if (seen > 2) return route.continue()
    await held
    return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Kein Refresh-Token' }) })
  })
  await page.goto('/')
  await expect(hint(page)).toBeVisible()
  await page.getByRole('button', { name: 'Stattdessen neu anmelden' }).click()
  await expect(page).toHaveURL('/login')

  // Warten, bis der Wiederversuch unterwegs ist, dann erst anmelden.
  await expect.poll(() => seen, { timeout: 15000 }).toBe(2)
  await page.getByLabel('E-Mail').fill(EMAIL)
  await page.getByLabel('Passwort').fill(PASSWORD)
  await page.getByRole('button', { name: 'Anmelden' }).click()
  await expect(page).toHaveURL('/')
  await expect(page.locator('[data-testid="nav-home"]')).toHaveAttribute('aria-current', 'page')

  release()
  await page.waitForTimeout(1500)
  await expect(page).toHaveURL('/')
  await expect(page.locator('[data-testid="nav-home"]')).toHaveAttribute('aria-current', 'page')
  await expect(hint(page)).toHaveCount(0)
})

// Eine abgelaufene Sitzung bleibt eine abgelaufene Sitzung: 401 bei der
// Erneuerung führt weiter zur Anmeldeseite.
test('führt ohne gültige Sitzung weiter zur Anmeldeseite', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL('/login')
  await expect(hint(page)).toHaveCount(0)
})
