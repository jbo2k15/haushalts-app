import { describe, it, expect, afterEach, vi } from 'vitest'
import cron from 'node-cron'
import { dutyFetchMinutes, dutyFetchSlots, dutyFetchCrons, minutesUntilNextDutyFetch, isDutyFetchMinute, DUTY_MORNING_CRON } from '../../src/services/duty-schedule.js'

const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

afterEach(() => {
  delete process.env.DUTY_FETCH_MINUTES
  vi.restoreAllMocks()
})

describe('dutyFetchMinutes', () => {
  it('nimmt ohne Angabe 15 Minuten', () => {
    expect(dutyFetchMinutes()).toBe(15)
  })

  it('übernimmt 15, 30 und 60', () => {
    for (const n of [15, 30, 60]) {
      process.env.DUTY_FETCH_MINUTES = ` ${n} `
      expect(dutyFetchMinutes()).toBe(n)
    }
  })

  it('fällt bei anderen Werten auf 15 zurück, statt dichter abzurufen', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const raw of ['1', '5', '0', '-15', '20', 'abc', '15.5']) {
      process.env.DUTY_FETCH_MINUTES = raw
      expect(dutyFetchMinutes()).toBe(15)
    }
    expect(log).toHaveBeenCalledTimes(7)
  })
})

describe('dutyFetchSlots', () => {
  it('ruft bei 15 Minuten 63-mal am Tag ab: 0 und 6 Uhr, dann 7:00 bis 22:00', () => {
    const slots = dutyFetchSlots(15).map(hhmm)
    expect(slots).toHaveLength(63)
    expect(slots.slice(0, 4)).toEqual(['00:00', '06:00', '07:00', '07:15'])
    expect(slots.at(-1)).toBe('22:00')
    // Die bisherigen Abrufzeiten bleiben im Raster enthalten.
    for (const t of ['00:00', '06:00', '12:00', '18:00', '21:00']) expect(slots).toContain(t)
    expect(slots.filter(t => t > '22:00' || (t > '00:00' && t < '06:00') || (t > '06:00' && t < '07:00'))).toEqual([])
  })

  it('ruft bei 30 Minuten 33-mal und bei 60 Minuten 18-mal ab', () => {
    expect(dutyFetchSlots(30)).toHaveLength(33)
    expect(dutyFetchSlots(60)).toHaveLength(18)
    expect(dutyFetchSlots(30).map(hhmm)).toContain('21:30')
    expect(dutyFetchSlots(30).map(hhmm)).not.toContain('21:45')
  })
})

describe('dutyFetchCrons', () => {
  it('deckt genau die Abrufzeiten außer Mitternacht ab', () => {
    for (const step of [15, 30, 60]) {
      const expressions = dutyFetchCrons(step)
      for (const e of expressions) expect(cron.validate(e)).toBe(true)
      const fired = new Set()
      for (const e of expressions) {
        const [min, hour] = e.split(' ')
        const minutes = min.startsWith('*/') ? Array.from({ length: 60 / Number(min.slice(2)) }, (_, i) => i * Number(min.slice(2))) : [Number(min)]
        const [from, to = from] = hour.split('-').map(Number)
        for (let h = from; h <= to; h++) for (const m of minutes) fired.add(h * 60 + m)
      }
      expect([...fired].sort((a, b) => a - b)).toEqual(dutyFetchSlots(step).filter(s => s !== 0))
    }
  })
})

describe('minutesUntilNextDutyFetch', () => {
  it('nennt tagsüber den nächsten Rasterpunkt', () => {
    expect(minutesUntilNextDutyFetch(10, 30, 15)).toBe(15)
    expect(minutesUntilNextDutyFetch(10, 31, 15)).toBe(14)
    expect(minutesUntilNextDutyFetch(10, 30, 30)).toBe(30)
    expect(minutesUntilNextDutyFetch(21, 50, 15)).toBe(10)
  })

  it('springt nachts auf 0, 6 und 7 Uhr', () => {
    expect(minutesUntilNextDutyFetch(22, 0, 15)).toBe(120)
    expect(minutesUntilNextDutyFetch(23, 59, 15)).toBe(1)
    expect(minutesUntilNextDutyFetch(0, 0, 15)).toBe(360)
    expect(minutesUntilNextDutyFetch(6, 0, 15)).toBe(60)
    expect(minutesUntilNextDutyFetch(6, 59, 15)).toBe(1)
  })
})

describe('DUTY_MORNING_CRON', () => {
  it('steht bei jedem Raster unter den Abrufen - der Scheduler hängt daran den zweiten Vortagsabgleich', () => {
    for (const step of [15, 30, 60]) {
      expect(dutyFetchCrons(step).filter(e => e === DUTY_MORNING_CRON)).toHaveLength(1)
    }
  })
})

describe('isDutyFetchMinute', () => {
  it('erkennt die Abrufminuten in Berliner Zeit, auch über die Zeitumstellung', () => {
    expect(isDutyFetchMinute(new Date('2026-12-18T09:15:20Z'))).toBe(true) // 10:15 MEZ
    expect(isDutyFetchMinute(new Date('2026-12-18T09:20:00Z'))).toBe(false)
    expect(isDutyFetchMinute(new Date('2026-12-17T23:00:00Z'))).toBe(true) // 0:00
    expect(isDutyFetchMinute(new Date('2026-12-18T02:00:00Z'))).toBe(false) // 3:00, nachts kein Abruf
    expect(isDutyFetchMinute(new Date('2026-07-01T20:00:00Z'))).toBe(true) // 22:00 MESZ
    expect(isDutyFetchMinute(new Date('2026-07-01T20:15:00Z'))).toBe(false) // 22:15
  })

  it('folgt dem eingestellten Raster', () => {
    expect(isDutyFetchMinute(new Date('2026-12-18T09:15:00Z'), 30)).toBe(false)
    expect(isDutyFetchMinute(new Date('2026-12-18T09:30:00Z'), 30)).toBe(true)
  })
})
