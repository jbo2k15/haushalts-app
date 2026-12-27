import { describe, it, expect, vi } from 'vitest'
import request from 'supertest'
import http from 'http'
import { format } from 'util'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import prisma from '../../src/lib/prisma.js'
import { createApp } from '../../src/app.js'
import { issueTicket } from '../../src/lib/sseTickets.js'

const app = createApp()
const JWT_SECRET = process.env.JWT_SECRET

async function createUser(overrides = {}) {
  const passwordHash = await bcrypt.hash('Test1234!x', 4)
  return prisma.user.create({
    data: {
      email: overrides.email ?? 'test@example.com',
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

describe('GET /api/health', () => {
  it('meldet ok, solange die Datenbank erreichbar ist', async () => {
    const res = await request(app).get('/api/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'ok' })
  })
})

describe('GET /api/vapid-public-key', () => {
  it('gibt den öffentlichen VAPID-Schlüssel für authentifizierte Nutzer zurück', async () => {
    const user = await createUser()
    const res = await request(app).get('/api/vapid-public-key').set(authHeader(user.id))
    expect(res.status).toBe(200)
    expect(res.body.key).toBe(process.env.VAPID_PUBLIC_KEY)
  })

  it('lehnt unauthentifizierte Anfrage ab', async () => {
    const res = await request(app).get('/api/vapid-public-key')
    expect(res.status).toBe(401)
  })
})

describe('Fehlerbehandlung', () => {
  it('gibt bei kaputtem JSON eine generische Meldung zurück (kein Parser-Detail-Leak)', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "a@b.c", ')
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Ungültige Anfrage')
    // Interne Parser-Meldung darf nicht durchsickern.
    expect(res.body.error).not.toMatch(/JSON|token|position/i)
  })
})

// Ein unerwarteter Fehler: nach außen nur eine allgemeine Meldung, im Log
// Methode, Pfad und Ursache. Die Zeile stand im Betrieb als "%s %s →" im Log,
// weil index.js vor jede Zeile die Uhrzeit setzt und ein Format-String dann
// nicht mehr an erster Stelle steht. Der Test stellt beides nach.
describe('Unerwarteter Serverfehler (500)', () => {
  async function provoke(path) {
    const user = await createUser()
    const failing = vi.spyOn(prisma.task, 'findMany').mockRejectedValue(new Error('Datenbank weg (Probe)'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await request(app).get(path).set(authHeader(user.id))
      return { res, calls: error.mock.calls }
    } finally {
      failing.mockRestore()
      error.mockRestore()
    }
  }

  it('antwortet mit 500 und einer allgemeinen Meldung ohne die Ursache', async () => {
    const { res } = await provoke('/api/tasks')
    expect(res.status).toBe(500)
    expect(res.body).toEqual({ error: 'Interner Serverfehler' })
    expect(JSON.stringify(res.body)).not.toContain('Datenbank weg')
  })

  it('schreibt Methode, Pfad und Ursache lesbar ins Log, mit und ohne Uhrzeit davor', async () => {
    const { calls } = await provoke('/api/tasks')
    expect(calls).toHaveLength(1)
    // So schreibt es console.error ohne die Uhrzeit (Tests, Skripte) ...
    expect(format(...calls[0])).toBe('Serverfehler: GET /api/tasks → Datenbank weg (Probe)')
    // ... und so im Betrieb, wo index.js die Uhrzeit als erstes Argument davorsetzt.
    expect(format('[12:00:00.000]', ...calls[0])).toBe('[12:00:00.000] Serverfehler: GET /api/tasks → Datenbank weg (Probe)')
  })

  it('schreibt den Pfad ohne Abfragezeichenkette', async () => {
    const { calls } = await provoke('/api/tasks?geheim=abc')
    expect(format(...calls[0])).not.toContain('geheim')
  })
})

describe('GET /api/events/ticket', () => {
  it('lehnt unauthentifizierte Anfrage ab', async () => {
    const res = await request(app).get('/api/events/ticket')
    expect(res.status).toBe(401)
  })

  it('gibt ein Ticket für einen authentifizierten Nutzer zurück', async () => {
    const user = await createUser({ email: 'ticket@test.com' })
    const res = await request(app).get('/api/events/ticket').set(authHeader(user.id))
    expect(res.status).toBe(200)
    expect(typeof res.body.ticket).toBe('string')
    expect(res.body.ticket.length).toBeGreaterThan(20)
  })
})

describe('GET /api/events (SSE)', () => {
  it('lehnt eine Anfrage ohne Ticket ab', async () => {
    const res = await request(app).get('/api/events')
    expect(res.status).toBe(401)
  })

  it('lehnt eine Anfrage mit ungültigem Ticket ab', async () => {
    const res = await request(app).get('/api/events').query({ ticket: 'ungueltig' })
    expect(res.status).toBe(401)
  })

  it('lehnt ein Ticket ab, dessen Nutzer nicht (mehr) freigeschaltet ist', async () => {
    // Ticket direkt ausstellen (der Endpoint würde einen nicht freigeschalteten
    // Nutzer gar nicht erst durchlassen) und die Prüfung beim Verbindungsaufbau
    // testen: die Freischaltung wird erneut kontrolliert.
    const user = await createUser({ email: 'pending@test.com', approved: false })
    const ticket = issueTicket(user.id)
    const res = await request(app).get('/api/events').query({ ticket })
    expect(res.status).toBe(401)
  })

  it('lehnt die zweite Verwendung desselben Tickets ab (single-use)', async () => {
    const user = await createUser({ email: 'onceonly@test.com' })
    const ticket = issueTicket(user.id)
    // Erste Einlösung öffnet den Stream (Verbindung bleibt offen) - über einen
    // echten Port, danach sofort trennen.
    const server = app.listen(0)
    try {
      const { port } = server.address()
      await new Promise((resolve) => {
        const req = http.get(`http://127.0.0.1:${port}/api/events?ticket=${ticket}`, res => {
          expect(res.statusCode).toBe(200)
          req.destroy()
          resolve()
        })
        req.on('error', () => resolve())
      })
    } finally {
      server.close()
    }
    // Zweite Einlösung desselben Tickets muss scheitern.
    const res = await request(app).get('/api/events').query({ ticket })
    expect(res.status).toBe(401)
  })

  it('öffnet einen event-stream für ein gültiges Ticket', async () => {
    const user = await createUser({ email: 'sse@test.com' })
    const ticketRes = await request(app).get('/api/events/ticket').set(authHeader(user.id))
    const ticket = ticketRes.body.ticket

    // The connection stays open indefinitely (SSE + a 25s keepalive interval),
    // so this can't be driven through supertest's normal request/response
    // buffering - listen on a real ephemeral port and inspect the raw stream
    // instead, destroying the socket once the first chunk confirms it's a
    // live event-stream.
    const server = app.listen(0)
    try {
      const { port } = server.address()
      await new Promise(resolve => {
        const req = http.get(`http://127.0.0.1:${port}/api/events?ticket=${ticket}`, res => {
          expect(res.statusCode).toBe(200)
          expect(res.headers['content-type']).toContain('text/event-stream')
          res.once('data', chunk => {
            expect(chunk.toString()).toContain('event: connected')
            req.destroy()
            resolve()
          })
        })
        req.on('error', () => resolve()) // destroying the socket triggers this - expected
      })
    } finally {
      server.close()
    }
  })
})
