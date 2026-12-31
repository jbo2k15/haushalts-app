import { test, expect } from '@playwright/test'
import { login } from './helpers.js'

// Die Sitzung hängt an einem Cookie, das nur der Server löschen kann. Früher
// zeigte die App nach dem Abmelden immer die Anmeldeseite, auch wenn der
// Server nicht zu erreichen war. Nach dem Neuladen war man wieder angemeldet,
// auf einem geteilten Gerät auch jemand anderes.

// Ohne Service Worker, siehe session-unreachable.spec.js.
test.use({ serviceWorkers: 'block' })

const button = page => page.getByTestId('logout')
const notice = page => page.getByTestId('notice').locator('[aria-live]')
const FAILED = 'Das Abmelden hat nicht geklappt. Du bist noch angemeldet.'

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

// Ein abgelaufenes Token löst eine Sitzungserneuerung aus, und die bringt ein
// frisches Cookie mit. Käme es erst nach dem Abmelden an, bestünde die Sitzung
// weiter.
test('Abmelden wartet eine laufende Sitzungserneuerung ab', async ({ page }) => {
  await openSettings(page)
  const order = []
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/auth/refresh', async route => {
    order.push('Erneuerung fragt')
    await held
    const response = await route.fetch()
    order.push('Erneuerung fertig')
    return route.fulfill({ response })
  }, { times: 1 })
  await page.route('**/api/auth/logout', route => { order.push('Abmelden'); return route.continue() })
  // Der zweite Versuch nach der Erneuerung endet hier, damit der Urlaubsmodus
  // in der gemeinsamen Testdatenbank aus bleibt.
  let expired = true
  await page.route('**/api/users/me/*', route => {
    if (!expired) return route.fulfill({ json: {} })
    expired = false
    return route.fulfill({ status: 401, json: { error: 'Token abgelaufen' } })
  })
  await page.getByRole('switch', { name: 'Urlaubsmodus aktivieren' }).click()
  await expect.poll(() => order).toEqual(['Erneuerung fragt'])

  await button(page).click()
  await expect(button(page)).toHaveText('Wird abgemeldet …')
  await page.waitForTimeout(300)
  expect(order).toEqual(['Erneuerung fragt'])
  release()
  await expect(page).toHaveURL('/login')
  expect(order).toEqual(['Erneuerung fragt', 'Erneuerung fertig', 'Abmelden'])
  await page.goto('/')
  await expect(page).toHaveURL('/login')
})
