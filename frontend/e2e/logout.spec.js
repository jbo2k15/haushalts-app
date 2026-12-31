import { test, expect } from '@playwright/test'
import { EMAIL, PASSWORD, login } from './helpers.js'

// Die Sitzung hängt an einem Cookie, das nur der Server löschen kann. Früher
// zeigte die App nach dem Abmelden immer die Anmeldeseite, auch wenn der
// Server nicht zu erreichen war. Nach dem Neuladen war man wieder angemeldet,
// auf einem geteilten Gerät auch jemand anderes.

// Ohne Service Worker, siehe session-unreachable.spec.js.
test.use({ serviceWorkers: 'block' })

const button = page => page.getByTestId('logout')
const notice = page => page.getByTestId('notice').locator('[aria-live]')
const FAILED = 'Das Abmelden hat nicht geklappt. Vermutlich bist du noch angemeldet.'
const LOCK = 'haushalt-sitzungserneuerung' // siehe oneTabAtATime in src/api/client.js

async function openSettings(page) {
  await login(page)
  await page.getByTestId('nav-settings').click()
  await expect(page).toHaveURL('/settings')
}

test('Abmelden ohne Verbindung sagt es und lässt sich wiederholen', async ({ page }) => {
  await openSettings(page)
  let fail = true
  await page.route('**/api/auth/logout', route => (fail ? route.abort('internetdisconnected') : route.continue()))
  await button(page).click()
  await expect(notice(page)).toContainText(FAILED)
  await expect(notice(page)).toContainText('Der Server ist gerade nicht erreichbar.')
  await expect(page).toHaveURL('/settings')
  await expect(button(page)).toHaveText('Abmelden')

  // Die Aussage stimmt: Nach dem Neuladen ist man weiter angemeldet.
  await page.reload()
  await expect(button(page)).toBeVisible()

  fail = false
  await button(page).click()
  await expect(page).toHaveURL('/login')
  await expect(notice(page)).toBeEmpty()
  await page.goto('/')
  await expect(page).toHaveURL('/login')
})

test('Lehnt der Server das Abmelden ab, steht sein Grund da', async ({ page }) => {
  await openSettings(page)
  await page.route('**/api/auth/logout', route => route.fulfill({ status: 429, json: { error: 'Zu viele Anfragen. Bitte warte 15 Minuten.' } }))
  await button(page).click()
  await expect(notice(page)).toContainText(FAILED)
  await expect(notice(page)).toContainText('Zu viele Anfragen. Bitte warte 15 Minuten.')
  await expect(page).toHaveURL('/settings')
})

test('Hängt die Verbindung, gibt das Abmelden nach 15 Sekunden auf; weitere Tipps schicken nichts', async ({ page }) => {
  await openSettings(page)
  let calls = 0
  await page.route('**/api/auth/logout', () => { calls += 1 }) // nie beantwortet
  await page.clock.install()
  await button(page).click()
  await expect(button(page)).toHaveText('Wird abgemeldet …')
  await expect.poll(() => calls).toBe(1)
  await button(page).click()
  await page.clock.fastForward(16000)
  await expect(notice(page)).toContainText(FAILED)
  await expect(button(page)).toHaveText('Abmelden')
  expect(calls).toBe(1)
})

// Ein abgelaufenes Token löst beim nächsten Aufruf eine Sitzungserneuerung aus.
// Der Aufruf danach endet hier, damit der Urlaubsmodus in der gemeinsamen
// Testdatenbank aus bleibt; ohne Token wird er wie vom Server abgelehnt.
async function expireTokenOnce(page) {
  let expired = true
  await page.route('**/api/users/me/*', route => {
    if (!expired && route.request().headers().authorization) return route.fulfill({ json: {} })
    expired = false
    return route.fulfill({ status: 401, json: { error: 'Token abgelaufen' } })
  })
}
const triggerRefresh = page => page.getByRole('switch', { name: 'Urlaubsmodus aktivieren' }).click()

function gate() {
  let open
  const opened = new Promise(resolve => { open = resolve })
  return { open, opened }
}

// Die Erneuerung bringt ein frisches Cookie mit. Käme es erst nach dem Abmelden
// an, bestünde die Sitzung weiter. Ohne https fehlt die Sperre des Browsers;
// dann muss es ohne sie gehen.
for (const locks of [true, false]) {
  test.describe(locks ? 'mit Sperre des Browsers (https)' : 'ohne Sperre des Browsers (Heimnetz ohne https)', () => {
    test.beforeEach(async ({ page }) => {
      if (!locks) await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { value: undefined }))
    })

    test('Abmelden wartet eine laufende Sitzungserneuerung ab', async ({ page }) => {
      await openSettings(page)
      const order = []
      const { open, opened } = gate()
      await page.route('**/api/auth/refresh', async route => {
        order.push('Erneuerung fragt')
        await opened
        const response = await route.fetch()
        order.push('Erneuerung fertig')
        return route.fulfill({ response })
      }, { times: 1 })
      await page.route('**/api/auth/logout', route => { order.push('Abmelden'); return route.continue() })
      await expireTokenOnce(page)
      await triggerRefresh(page)
      await expect.poll(() => order).toEqual(['Erneuerung fragt'])

      await button(page).click()
      await expect(button(page)).toHaveText('Wird abgemeldet …')
      await page.waitForTimeout(300)
      expect(order).toEqual(['Erneuerung fragt'])
      open()
      await expect(page).toHaveURL('/login')
      expect(order).toEqual(['Erneuerung fragt', 'Erneuerung fertig', 'Abmelden'])
      await page.goto('/')
      await expect(page).toHaveURL('/login')
    })

    test('Während des Abmeldens beginnt keine Sitzungserneuerung', async ({ page }) => {
      await openSettings(page)
      let refreshes = 0
      const { open, opened } = gate()
      await page.route('**/api/auth/logout', async route => { await opened; return route.continue() })
      await page.route('**/api/auth/refresh', route => { refreshes += 1; return route.continue() })
      await expireTokenOnce(page)
      await button(page).click()
      await expect(button(page)).toHaveText('Wird abgemeldet …')
      await triggerRefresh(page)
      await page.waitForTimeout(300)
      expect(refreshes).toBe(0)
      open()
      await expect(page).toHaveURL('/login')
      await page.waitForTimeout(300)
      expect(refreshes).toBe(0)
      await page.goto('/')
      await expect(page).toHaveURL('/login')
    })
  })
}

test('Abmelden wartet auf einen anderen Tab, aber nicht ohne Ende', async ({ page, context }) => {
  await openSettings(page)
  let calls = 0
  await page.route('**/api/auth/logout', route => { calls += 1; return route.continue() })
  const other = await context.newPage()
  await other.goto('/login')
  await other.evaluate(name => new Promise(held => {
    navigator.locks.request(name, () => new Promise(release => { window.releaseLock = release; held() }))
  }), LOCK)

  await page.clock.install()
  await button(page).click()
  await expect(button(page)).toHaveText('Wird abgemeldet …')
  await page.clock.fastForward(16000)
  await expect(notice(page)).toContainText(FAILED)
  expect(calls).toBe(0)

  // Gibt der andere Tab frei, geht es sofort weiter.
  await button(page).click()
  await expect(notice(page)).toBeEmpty()
  expect(calls).toBe(0)
  await other.evaluate(() => window.releaseLock())
  await expect(page).toHaveURL('/login')
  expect(calls).toBe(1)
})

// Die abgewartete Erneuerung stößt an die Anfragegrenze, und der ganzseitige
// Hinweis erscheint („Warst du angemeldet, bleibst du es“).
async function logoutDuringPause(page) {
  await openSettings(page)
  const refresh = gate()
  const logout = gate()
  await page.route('**/api/auth/refresh', async route => {
    await refresh.opened
    return route.fulfill({ status: 429, headers: { 'Retry-After': '600' }, json: { error: 'Zu viele Anfragen.' } })
  })
  await expireTokenOnce(page)
  const asked = page.waitForRequest('**/api/auth/refresh')
  await triggerRefresh(page)
  await asked
  await page.route('**/api/auth/logout', async route => { await logout.opened; return route.fulfill({ json: { message: 'Abgemeldet' } }) })
  await button(page).click()
  refresh.open()
  await expect(page.getByRole('heading', { name: 'Einen Moment bitte' })).toBeVisible()
  return logout.open
}

test('Nach gelungenem Abmelden bleibt kein Pausenhinweis stehen', async ({ page }) => {
  const finishLogout = await logoutDuringPause(page)
  finishLogout()
  await expect(page).toHaveURL('/login')
  await expect(page.getByRole('heading', { name: 'Einen Moment bitte' })).toHaveCount(0)
})

test('Ein spätes Abmelden hebt eine neue Anmeldung nicht auf', async ({ page }) => {
  const finishLogout = await logoutDuringPause(page)
  await page.getByRole('button', { name: 'Stattdessen neu anmelden' }).click()
  await page.locator('input[type="email"]').fill(EMAIL)
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: 'Anmelden' }).click()
  await expect(page).toHaveURL('/')
  finishLogout()
  await page.waitForTimeout(500)
  await expect(page).toHaveURL('/')
  await expect(page.getByTestId('nav-home')).toBeVisible()
})
