import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import request from 'supertest'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import prisma from '../../src/lib/prisma.js'
import { createApp } from '../../src/app.js'

// Fehlende oder falsch typisierte Eingaben muss jede Route selbst als
// 400/401 ablehnen. Ein 500 hieße: Die Anfrage ist bis in Code gelaufen, der
// die Eingabe ungeprüft benutzt (TypeError), und landet als Fehlerzeile im
// Server-Log - bei den Anmelde-Routen sogar ohne Anmeldung auslösbar.

const app = createApp()
const JWT_SECRET = process.env.JWT_SECRET
const PASSWORD = 'Test1234!x'

async function createUser(overrides = {}) {
  const passwordHash = await bcrypt.hash(PASSWORD, 4)
  return prisma.user.create({
    data: {
      email: `user-${Math.random().toString(36).slice(2)}@test.com`,
      passwordHash,
      name: 'Test User',
      role: 'user',
      approved: true,
      ...overrides,
    },
  })
}

function authHeader(userId) {
  const token = jwt.sign({ userId }, JWT_SECRET, { expiresIn: '15m' })
  return { Authorization: `Bearer ${token}` }
}

let errorLog
beforeEach(() => {
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  // Der zentrale Fehler-Handler schreibt nur bei Status >= 500 ins Log.
  expect(errorLog).not.toHaveBeenCalled()
  vi.restoreAllMocks()
})

describe('Anfragen ganz ohne Inhalt (ohne Anmeldung erreichbar)', () => {
  it.each([
    ['POST', '/api/auth/login', 401],
    ['POST', '/api/auth/register', 404], // Registrierung ist standardmäßig aus
    ['POST', '/api/auth/forgot-password', 400],
    ['POST', '/api/auth/reset-password', 400],
  ])('%s %s antwortet mit %i statt 500', async (method, path, expected) => {
    const res = await request(app)[method.toLowerCase()](path)
    expect(res.status).toBe(expected)
    expect(res.body.error).toEqual(expect.any(String))
  })
})

describe('Anfragen ganz ohne Inhalt (angemeldet)', () => {
  it.each([
    ['PUT', '/api/users/me'],
    ['PUT', '/api/users/me/vacation'],
    ['POST', '/api/users/push-subscription'],
    ['DELETE', '/api/users/push-subscription'],
    ['POST', '/api/auth/change-password'],
  ])('%s %s antwortet mit 400 statt 500', async (method, path) => {
    const user = await createUser()
    const res = await request(app)[method.toLowerCase()](path).set(authHeader(user.id))
    expect(res.status).toBe(400)
  })

  it('POST /api/storage/locations/reorder antwortet mit 400 statt 500', async () => {
    const admin = await createUser({ role: 'admin' })
    const res = await request(app).post('/api/storage/locations/reorder').set(authHeader(admin.id))
    expect(res.status).toBe(400)
  })

  it('PUT /api/weather/threshold antwortet mit 400 statt 500', async () => {
    const admin = await createUser({ role: 'admin' })
    const res = await request(app).put('/api/weather/threshold').set(authHeader(admin.id))
    expect(res.status).toBe(400)
    expect(res.body.error).toEqual(expect.any(String))
  })

  it('Umsortieren von Kategorien und Artikeln antwortet mit 400 statt 500', async () => {
    const user = await createUser()
    const location = await prisma.storageLocation.create({ data: { name: 'Keller', sortOrder: 0 } })
    const category = await prisma.storageCategory.create({ data: { name: 'Konserven', locationId: location.id, sortOrder: 0 } })

    const categories = await request(app).post(`/api/storage/locations/${location.id}/categories/reorder`).set(authHeader(user.id))
    const items = await request(app).post(`/api/storage/categories/${category.id}/items/reorder`).set(authHeader(user.id))

    expect(categories.status).toBe(400)
    expect(items.status).toBe(400)
  })
})

describe('Falsch typisierte Eingaben', () => {
  it.each([
    ['Zahl', 5],
    ['Liste', ['Neu']],
    ['Objekt', { trim: 'x' }],
    ['Wahrheitswert', true],
  ])('PUT /api/users/me lehnt einen Namen vom Typ %s ab und ändert nichts', async (_label, name) => {
    const user = await createUser({ name: 'Alt' })
    const res = await request(app).put('/api/users/me').set(authHeader(user.id)).send({ name })
    expect(res.status).toBe(400)
    expect((await prisma.user.findUnique({ where: { id: user.id } })).name).toBe('Alt')
  })

  it.each([
    ['Liste aus gültigen Zeichen', ['A', 'b', '1', '!', 'x', 'x', 'x', 'x', 'x', 'x']],
    ['Objekt mit Länge', { length: 12 }],
    ['Zahl', 1234567890],
  ])('POST /api/auth/change-password lehnt ein neues Passwort vom Typ %s ab und behält das alte', async (_label, newPassword) => {
    const user = await createUser()
    const res = await request(app).post('/api/auth/change-password').set(authHeader(user.id))
      .send({ currentPassword: PASSWORD, newPassword })
    expect(res.status).toBe(400)
    const stored = await prisma.user.findUnique({ where: { id: user.id } })
    expect(await bcrypt.compare(PASSWORD, stored.passwordHash)).toBe(true)
  })

  it.each([
    ['Text', '5'],
    ['Liste', [5]],
    ['Objekt', { valueOf: 5 }],
    ['Wahrheitswert', true],
    ['null', null],
  ])('PUT /api/weather/threshold lehnt eine Regenmenge vom Typ %s ab und speichert nichts', async (_label, thresholdMM) => {
    const admin = await createUser({ role: 'admin' })
    const res = await request(app).put('/api/weather/threshold').set(authHeader(admin.id)).send({ thresholdMM })
    expect(res.status).toBe(400)
    expect(await prisma.appSettings.findUnique({ where: { id: 'singleton' } })).toBeNull()
  })

  it('POST /api/auth/reset-password lehnt ein neues Passwort als Liste ab und verbraucht den Link nicht', async () => {
    const user = await createUser()
    const { createHash } = await import('crypto')
    const token = 'reset-token-fuer-typtest'
    await prisma.passwordResetToken.create({
      data: { userId: user.id, token: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 60_000) },
    })

    const res = await request(app).post('/api/auth/reset-password')
      .send({ token, newPassword: ['A', 'b', '1', '!', 'x', 'x', 'x', 'x', 'x', 'x'] })

    expect(res.status).toBe(400)
    expect((await prisma.passwordResetToken.findFirst({ where: { userId: user.id } })).used).toBe(false)
  })

  it.each([
    ['Zahl', { email: 5, password: 5 }],
    ['Liste', { email: ['a@test.com'], password: ['x'] }],
    ['null', { email: null, password: null }],
  ])('POST /api/auth/login lehnt Anmeldedaten vom Typ %s mit 401 ab', async (_label, body) => {
    const res = await request(app).post('/api/auth/login').send(body)
    expect(res.status).toBe(401)
  })

  it('POST /api/auth/forgot-password lehnt eine Adresse als Liste ab', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: ['a@test.com'] })
    expect(res.status).toBe(400)
  })
})
