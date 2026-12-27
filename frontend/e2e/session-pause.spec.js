import { test, expect } from '@playwright/test'
import { login, EMAIL, PASSWORD } from './helpers.js'

// Die Sitzungserneuerung hat eine Anfragegrenze je IP. Ist sie erreicht,
// antwortet der Server mit 429, die Sitzung besteht aber weiter. Früher sprang
// die App dann zur Anmeldeseite. Jetzt wartet sie mit einem Hinweis und macht
// von selbst weiter. Die 429 wird hier nachgestellt, weil die Grenzen im
// Testbetrieb aus sind.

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
  await expect(page.getByRole('status')).toContainText('Du bleibst angemeldet.')
  await expect(page.getByRole('status')).toContainText('Gleich geht es von selbst weiter.')
  await expect(page).toHaveURL('/')
  await expect(page).toHaveTitle('Einen Moment bitte – Haushalt')
  // Die Navigation führt während der Pause nirgendwohin und fehlt deshalb.
  await expect(page.locator('[data-testid="nav-home"]')).toHaveCount(0)

  // Ohne Zutun: Nach der genannten Zeit steht wieder die Aufgabenliste da.
  await expect(page.locator('[data-testid="nav-home"]')).toHaveAttribute('aria-current', 'page', { timeout: 15000 })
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
})

// Eine abgelaufene Sitzung bleibt eine abgelaufene Sitzung: 401 bei der
// Erneuerung führt weiter zur Anmeldeseite.
test('führt ohne gültige Sitzung weiter zur Anmeldeseite', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL('/login')
  await expect(hint(page)).toHaveCount(0)
})
