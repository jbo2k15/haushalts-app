import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { createApp } from '../../src/app.js'

// app.js only wires up express-rate-limit when NODE_ENV !== 'test' (to avoid
// the limiter interfering with every other test file, which all share one
// IP - '::ffff:127.0.0.1' - and would otherwise trip the limits within a
// handful of requests). To verify the limiter itself is actually wired up
// correctly, build one extra app instance with NODE_ENV briefly flipped away
// from 'test', scoped to this file only.
function createAppWithRateLimiting() {
  const original = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    return createApp()
  } finally {
    process.env.NODE_ENV = original
  }
}

describe('Rate limiting (nur aktiv außerhalb von NODE_ENV=test)', () => {
  it('blockiert nach 10 Login-Versuchen innerhalb des Zeitfensters', async () => {
    const limitedApp = createAppWithRateLimiting()

    let lastStatus
    for (let i = 0; i < 11; i++) {
      const res = await request(limitedApp).post('/api/auth/login').send({ email: 'nobody@test.com', password: 'wrong' })
      lastStatus = res.status
    }
    expect(lastStatus).toBe(429)
  })

  it('blockiert /refresh nach 30 Anfragen aus der App selbst', async () => {
    const limitedApp = createAppWithRateLimiting()
    let lastStatus
    for (let i = 0; i < 31; i++) {
      lastStatus = (await request(limitedApp).post('/api/auth/refresh').set('Sec-Fetch-Site', 'same-origin')).status
    }
    expect(lastStatus).toBe(429)
  })

  // Sonst könnte eine beliebige Webseite den Browser eines Nutzers die Grenze
  // aufbrauchen lassen: Die App zeigte bis zu 15 Minuten die Anmeldeseite, und
  // niemand im Haushalt (eine gemeinsame IP) könnte sich anmelden oder sein
  // Passwort zurücksetzen.
  it.each([
    '/api/auth/login',
    '/api/auth/register',
    '/api/auth/forgot-password',
    '/api/auth/reset-password',
    '/api/auth/change-password',
    '/api/auth/refresh',
    '/api/auth/logout',
  ])('zählt abgelehnte Anfragen fremder Herkunft an %s nicht mit', async (path) => {
    const limitedApp = createAppWithRateLimiting()
    for (let i = 0; i < 40; i++) {
      const res = await request(limitedApp).post(path).set({ 'Sec-Fetch-Site': 'cross-site', Origin: 'https://fremd.example.org' })
      expect(res.status).toBe(403)
    }
    const own = await request(limitedApp).post(path).set('Sec-Fetch-Site', 'same-origin')
    expect(own.status).not.toBe(429)
    expect(own.status).not.toBe(403)
  })

  // Gegenprobe: Die Grenze selbst gilt weiter, auch für Anfragen ohne
  // Browser-Kopfzeilen (Skripte), die die Herkunftsprüfung durchlässt.
  it('blockiert /forgot-password nach 5 Anfragen aus der App selbst', async () => {
    const limitedApp = createAppWithRateLimiting()
    let lastStatus
    for (let i = 0; i < 6; i++) {
      lastStatus = (await request(limitedApp).post('/api/auth/forgot-password').set('Sec-Fetch-Site', 'same-origin').send({})).status
    }
    expect(lastStatus).toBe(429)
  })

  it('lässt Anfragen an andere Routen durch, solange deren eigenes Limit nicht erreicht ist', async () => {
    const limitedApp = createAppWithRateLimiting()
    const res = await request(limitedApp).get('/api/health')
    expect(res.status).toBe(200)
  })
})
