import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import request from 'supertest'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import prisma from '../../src/lib/prisma.js'
import { createApp } from '../../src/app.js'

const app = createApp()
const JWT_SECRET = process.env.JWT_SECRET

const ORIGINAL_LAT = process.env.WEATHER_LAT
const ORIGINAL_LON = process.env.WEATHER_LON

async function createUser(overrides = {}) {
  const passwordHash = await bcrypt.hash('Test1234!x', 4)
  return prisma.user.create({
    data: { email: 'user@test.com', passwordHash, name: 'Test User', role: 'user', approved: true, ...overrides },
  })
}

function authHeader(userId) {
  const token = jwt.sign({ userId }, JWT_SECRET, { expiresIn: '15m' })
  return { Authorization: `Bearer ${token}` }
}

beforeEach(() => {
  process.env.WEATHER_LAT = '51.5'
  process.env.WEATHER_LON = '7.5'
})

afterEach(() => {
  process.env.WEATHER_LAT = ORIGINAL_LAT
  process.env.WEATHER_LON = ORIGINAL_LON
})

describe('GET /api/weather/status', () => {
  it('lehnt unauthentifizierte Anfrage ab', async () => {
    const res = await request(app).get('/api/weather/status')
    expect(res.status).toBe(401)
  })

  it('lehnt Zugriff für Nicht-Admins ab', async () => {
    const user = await createUser()
    const res = await request(app).get('/api/weather/status').set(authHeader(user.id))
    expect(res.status).toBe(403)
  })

  it('gibt den Wetter-Status für Admins zurück', async () => {
    const admin = await createUser({ role: 'admin' })
    const res = await request(app).get('/api/weather/status').set(authHeader(admin.id))
    expect(res.status).toBe(200)
    expect(res.body).toHaveProperty('configured', true)
    expect(res.body).toHaveProperty('thresholdMM')
    expect(res.body).toHaveProperty('rainMM')
    expect(res.body).toHaveProperty('checkedAt')
  })

  it('meldet configured:false ohne WEATHER_LAT/WEATHER_LON', async () => {
    delete process.env.WEATHER_LAT
    delete process.env.WEATHER_LON
    const admin = await createUser({ role: 'admin' })
    const res = await request(app).get('/api/weather/status').set(authHeader(admin.id))
    expect(res.body.configured).toBe(false)
  })
})

describe('PUT /api/weather/threshold', () => {
  it('lehnt unauthentifizierte Anfrage ab', async () => {
    const res = await request(app).put('/api/weather/threshold').send({ thresholdMM: 8 })
    expect(res.status).toBe(401)
  })

  it('lehnt Zugriff für Nicht-Admins ab und speichert nichts', async () => {
    const user = await createUser()
    const res = await request(app).put('/api/weather/threshold').set(authHeader(user.id)).send({ thresholdMM: 8 })
    expect(res.status).toBe(403)
    expect(await prisma.appSettings.findUnique({ where: { id: 'singleton' } })).toBeNull()
  })

  it('speichert die Schwelle, und der Status zeigt sie danach an', async () => {
    const admin = await createUser({ role: 'admin' })
    const res = await request(app).put('/api/weather/threshold').set(authHeader(admin.id)).send({ thresholdMM: 8 })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ thresholdMM: 8 })

    const status = await request(app).get('/api/weather/status').set(authHeader(admin.id))
    expect(status.body.thresholdMM).toBe(8)
    expect(status.body.minThresholdMM).toBe(0.5)
    expect(status.body.maxThresholdMM).toBe(50)
  })

  it('rundet auf eine Nachkommastelle', async () => {
    const admin = await createUser({ role: 'admin' })
    const res = await request(app).put('/api/weather/threshold').set(authHeader(admin.id)).send({ thresholdMM: 2.449 })
    expect(res.body).toEqual({ thresholdMM: 2.4 })
  })

  it('lässt die Selbst-Registrierung unberührt (gleiche Einstellungszeile)', async () => {
    const admin = await createUser({ role: 'admin' })
    await prisma.appSettings.create({ data: { id: 'singleton', registrationEnabled: true } })
    await request(app).put('/api/weather/threshold').set(authHeader(admin.id)).send({ thresholdMM: 3 })
    const settings = await prisma.appSettings.findUnique({ where: { id: 'singleton' } })
    expect(settings.registrationEnabled).toBe(true)
    expect(settings.weatherRainThresholdMM).toBe(3)
  })

  it.each([
    ['0', 0],
    ['unter der Untergrenze', 0.4],
    ['negativ', -5],
    ['über der Obergrenze', 50.1],
  ])('lehnt %s mit 400 und deutscher Meldung ab', async (_label, thresholdMM) => {
    const admin = await createUser({ role: 'admin' })
    const res = await request(app).put('/api/weather/threshold').set(authHeader(admin.id)).send({ thresholdMM })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Die Regenmenge muss zwischen 0,5 und 50 mm liegen.')
    expect(await prisma.appSettings.findUnique({ where: { id: 'singleton' } })).toBeNull()
  })

  // Erst runden, dann prüfen: Was auf einen erlaubten Wert rundet, wird
  // angenommen; gespeichert wird nie etwas außerhalb der Grenzen.
  it.each([
    [0.45, 0.5],
    [50.04, 50],
  ])('nimmt %d an und speichert %d', async (thresholdMM, stored) => {
    const admin = await createUser({ role: 'admin' })
    const res = await request(app).put('/api/weather/threshold').set(authHeader(admin.id)).send({ thresholdMM })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ thresholdMM: stored })
  })

  it.each([0.44, 50.06])('lehnt %d ab (rundet auf einen Wert außerhalb der Grenzen)', async (thresholdMM) => {
    const admin = await createUser({ role: 'admin' })
    const res = await request(app).put('/api/weather/threshold').set(authHeader(admin.id)).send({ thresholdMM })
    expect(res.status).toBe(400)
    expect(await prisma.appSettings.findUnique({ where: { id: 'singleton' } })).toBeNull()
  })

  it.each([0.5, 50])('nimmt den Grenzwert %d an', async (thresholdMM) => {
    const admin = await createUser({ role: 'admin' })
    const res = await request(app).put('/api/weather/threshold').set(authHeader(admin.id)).send({ thresholdMM })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ thresholdMM })
  })
})
