import { test, expect } from '@playwright/test'
import path from 'path'
import { fileURLToPath } from 'url'
import { login } from '../e2e/helpers.js'

// Nimmt die acht PWA-Install-Screenshots (manifest.screenshots) im neuen
// Design auf und legt sie in public/screenshots ab. Kein Test im engeren Sinn,
// sondern ein reproduzierbarer Aufnahme-Lauf — daher eigenes testDir +
// eigene Config (playwright.screenshots.config.js), außerhalb des CI-E2E-Laufs.
// Aufnahme im Telefon-Format (viewport, nicht fullPage): das ist die
// Above-the-fold-Ansicht inkl. Bottom-Nav, wie sie die Installations-UI zeigt.
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const outDir = path.resolve(__dirname, '../public/screenshots')

const ANNA = { email: 'anna@example.com', password: 'Screenshot1234!' }

test('Screenshots aufnehmen', async ({ page }) => {
  // Push-Prompt-Banner stummschalten: headless sind Notifications "denied",
  // was sonst ein "Push blockiert"-Banner auf dem Home-Screenshot zeigt. Der
  // pushSnoozedUntil-Key ist der reguläre "Morgen erinnern"-Zustand.
  await page.addInitScript(() => {
    localStorage.setItem('pushSnoozedUntil', String(Date.now() + 365 * 24 * 60 * 60 * 1000))
  })

  // 1) Login-Seite (vor dem Anmelden)
  await page.goto('/login')
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible()
  await page.screenshot({ path: path.join(outDir, 'login.png') })

  // 2) Aufgaben (Home)
  await login(page, ANNA)
  await expect(page.getByText('Blumen gießen').first()).toBeVisible()
  await expect(page.locator('[data-testid="nav-home"]')).toHaveAttribute('aria-current', 'page')
  await page.screenshot({ path: path.join(outDir, 'home.png') })

  // 3) Vorrat
  await page.locator('[data-testid="nav-storage"]').click()
  await expect(page).toHaveURL('/storage')
  await expect(page.getByRole('heading', { name: 'Vorrat' })).toBeVisible()
  await expect(page.getByText('Fischstäbchen').first()).toBeVisible()
  await page.screenshot({ path: path.join(outDir, 'storage.png') })

  // 4) Vorrat im Sortier-Zustand (große Griffe, "Fertig" schaltet zurück)
  await page.locator('[data-testid="arrange-start"]').click()
  await expect(page.locator('[data-testid="sort-banner"]')).toBeVisible()
  await page.screenshot({ path: path.join(outDir, 'storage-sort.png') })
  await page.locator('[data-testid="sort-done"]').click()
  await expect(page.locator('[data-testid="sort-banner"]')).toHaveCount(0)
  await page.locator('[data-testid="nav-home"]').click()
  await expect(page.locator('[data-testid="nav-home"]')).toHaveAttribute('aria-current', 'page')

  // 5) Ruhmeshalle
  await page.locator('[data-testid="nav-hall-of-fame"]').click()
  await expect(page.getByRole('heading', { name: 'Ruhmeshalle' })).toBeVisible()
  await expect(page.getByText('Anna').first()).toBeVisible()
  await expect(page.locator('[data-testid="nav-hall-of-fame"]')).toHaveAttribute('aria-current', 'page')
  // Direkt laden statt nur wischen: nach dem Tab-Wechsel bleibt das Karussell
  // sonst um einige Pixel versetzt stehen (linker Rand der Startseite im Bild).
  await page.goto('/hall-of-fame')
  await expect(page.getByRole('heading', { name: 'Ruhmeshalle' })).toBeVisible()
  await expect(page.getByText('Anna').first()).toBeVisible()
  await page.waitForTimeout(400) // Carousel-Position settlen lassen
  await page.screenshot({ path: path.join(outDir, 'halloffame.png') })

  // 6) Verwaltung (Anna ist Admin)
  await page.locator('[data-testid="nav-admin"]').click()
  await expect(page).toHaveURL('/admin')
  await expect(page.getByRole('button', { name: '+ Neue Aufgabe' })).toBeVisible()
  // Der einmalige Hinweis zur Aufwand-Einstufung verdeckt sonst die halbe Liste.
  await page.getByRole('button', { name: 'Verstanden' }).click()
  await expect(page.getByRole('button', { name: 'Verstanden' })).toHaveCount(0)
  await page.screenshot({ path: path.join(outDir, 'admin.png') })

  // 7) Aufgabe bearbeiten: ein Tipp auf die Zeile öffnet den Dialog. Der
  // Fokus liegt danach im Titelfeld; für die Aufnahme ohne Schreibmarke.
  // "Mehr Optionen" zugeklappt: Das Bild soll zeigen, wie wenig eine Aufgabe
  // braucht (und die Datumsfelder darunter zeigen ohne deutsche
  // Browser-Sprache "mm/dd/yyyy").
  await page.locator('[data-testid="sortable-task"][data-task-title="Bad putzen"] [data-testid="task-edit"]').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByLabel('Titel')).toHaveValue('Bad putzen')
  const moreOptions = page.locator('[data-testid="task-more-options-toggle"]')
  if (await moreOptions.getAttribute('aria-expanded') === 'true') await moreOptions.click()
  await expect(moreOptions).toHaveAttribute('aria-expanded', 'false')
  await page.getByLabel('Titel').blur()
  await page.screenshot({ path: path.join(outDir, 'task-edit.png') })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // 8) Einstellungen
  // Direkt laden: nach dem Dialog steht die Seite sonst nicht am Anfang.
  await page.goto('/settings')
  await expect(page).toHaveURL('/settings')
  await expect(page.getByRole('heading', { name: 'Einstellungen' })).toBeVisible()
  await expect(page.getByLabel('Anzeigename')).toHaveValue('Anna')
  await page.screenshot({ path: path.join(outDir, 'settings.png') })
})
