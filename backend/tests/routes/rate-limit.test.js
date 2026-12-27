import { describe, it, expect, vi } from 'vitest'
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

  // Gegenprobe: Jede Grenze gilt für echte Anfragen weiter, aus der App
  // (same-origin) wie von einem Skript ohne Browser-Kopfzeilen, das die
  // Herkunftsprüfung durchlässt.
  const limits = [
    ['/api/auth/login', 10],
    ['/api/auth/register', 5],
    ['/api/auth/forgot-password', 5],
    ['/api/auth/reset-password', 5],
    ['/api/auth/change-password', 5],
    ['/api/auth/refresh', 30],
    ['/api/auth/logout', 20],
  ]
  describe.each([
    ['aus der App selbst', { 'Sec-Fetch-Site': 'same-origin' }],
    ['ohne Browser-Kopfzeilen', {}],
  ])('Grenze greift %s', (_label, headers) => {
    it.each(limits)('%s lässt %i Anfragen durch und blockiert die nächste', async (path, max) => {
      const limitedApp = createAppWithRateLimiting()
      for (let i = 0; i < max; i++) {
        expect((await request(limitedApp).post(path).set(headers).send({})).status).not.toBe(429)
      }
      expect((await request(limitedApp).post(path).set(headers).send({})).status).toBe(429)
    })
  })

  // Ohne https schickt ein Browser bei einem eingebetteten Bild keine der
  // Kopfzeilen, an denen die Herkunftsprüfung eine fremde Seite erkennt. Die
  // Anmelde-Routen kennen nur POST; anderes darf ihre Grenze nicht aufbrauchen.
  it.each(limits)('GET-Anfragen an %s zählen nicht auf die Grenze der Route', async (path, max) => {
    const limitedApp = createAppWithRateLimiting()
    for (let i = 0; i < max + 5; i++) {
      expect((await request(limitedApp).get(path)).status).not.toBe(429)
    }
    expect((await request(limitedApp).post(path).send({})).status).not.toBe(429)
  })

  // Die allgemeine Grenze zählt solche Anfragen weiter mit.
  it('GET-Anfragen an eine Anmelde-Route zählen auf die allgemeine Grenze', async () => {
    const limitedApp = createAppWithRateLimiting()
    const res = await request(limitedApp).get('/api/auth/login')
    expect(Number(res.headers['ratelimit-remaining'])).toBe(1499)
  })

  // Die allgemeine Grenze gilt für den ganzen Haushalt (eine gemeinsame IP).
  // Eine fremde Seite darf sie nicht aufbrauchen können: Was die
  // Herkunftsprüfung vor /api ablehnt, zählt nicht mit.
  it.each([
    ['get', '/api/health'],
    ['get', '/api/tasks'],
    ['post', '/api/tasks'],
    ['get', '/api/display/overview'],
    ['get', '/api/gibt-es-nicht'],
  ])('zählt abgelehnte Anfragen fremder Herkunft an %s %s nicht auf die allgemeine Grenze', async (method, path) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const limitedApp = createAppWithRateLimiting()
      for (let i = 0; i < 40; i++) {
        const res = await request(limitedApp)[method](path).set({ 'Sec-Fetch-Site': 'cross-site', Origin: 'https://fremd.example.org' }).send({})
        expect(res.status).toBe(403)
        expect(res.headers['ratelimit-remaining']).toBeUndefined()
      }
      const own = await request(limitedApp).get('/api/health').set('Sec-Fetch-Site', 'same-origin')
      expect(own.status).toBe(200)
      expect(Number(own.headers['ratelimit-remaining'])).toBe(1499)
    } finally {
      warn.mockRestore()
    }
  })

  // Gegenprobe: Die allgemeine Grenze zählt echte Anfragen weiter, aus der App
  // wie von einem Skript ohne Browser-Kopfzeilen.
  it.each([
    ['aus der App selbst', { 'Sec-Fetch-Site': 'same-origin' }],
    ['ohne Browser-Kopfzeilen', {}],
  ])('die allgemeine Grenze zählt Anfragen %s', async (_label, headers) => {
    const limitedApp = createAppWithRateLimiting()
    const first = await request(limitedApp).get('/api/health').set(headers)
    const second = await request(limitedApp).get('/api/health').set(headers)
    expect(Number(first.headers['ratelimit-remaining'])).toBe(1499)
    expect(Number(second.headers['ratelimit-remaining'])).toBe(1498)
  })

  // Vorab-Anfragen (OPTIONS) beantwortet cors() vor den Grenzen; auch sie
  // dürfen die allgemeine Grenze nicht aufbrauchen.
  it('zählt CORS-Vorabanfragen fremder Herkunft nicht auf die allgemeine Grenze', async () => {
    const limitedApp = createAppWithRateLimiting()
    for (let i = 0; i < 40; i++) {
      const res = await request(limitedApp).options('/api/tasks')
        .set({ Origin: 'https://fremd.example.org', 'Sec-Fetch-Site': 'cross-site', 'Access-Control-Request-Method': 'POST' })
      expect(res.status).toBe(204)
      expect(res.headers['ratelimit-remaining']).toBeUndefined()
    }
    const own = await request(limitedApp).get('/api/health').set('Sec-Fetch-Site', 'same-origin')
    expect(Number(own.headers['ratelimit-remaining'])).toBe(1499)
  })

  // Rücksprung (API_ORIGIN_CHECK=log): Verhalten wie vor der Prüfung, fremde
  // Anfragen laufen durch und zählen mit.
  it('zählt fremde Anfragen mit, solange die Prüfung nur protokolliert', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    process.env.API_ORIGIN_CHECK = 'log'
    try {
      const limitedApp = createAppWithRateLimiting()
      const foreign = await request(limitedApp).get('/api/health').set({ 'Sec-Fetch-Site': 'cross-site', Origin: 'https://fremd.example.org' })
      expect(foreign.status).toBe(200)
      expect(Number(foreign.headers['ratelimit-remaining'])).toBe(1499)
    } finally {
      delete process.env.API_ORIGIN_CHECK
      warn.mockRestore()
    }
  })

  it('lässt Anfragen an andere Routen durch, solange deren eigenes Limit nicht erreicht ist', async () => {
    const limitedApp = createAppWithRateLimiting()
    const res = await request(limitedApp).get('/api/health')
    expect(res.status).toBe(200)
  })
})
