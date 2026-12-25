// Gilt, solange der Haushalt keine eigenen Zeiten gespeichert hat - dieselben
// Werte, mit denen der Zeitplan im Backend dann rechnet (scheduler.js).
export const DEFAULT_REMINDER_TIMES = { dailyTime: '21:00', weeklyDay: 6, weeklyTime: '09:00', monthlyDay: 1, monthlyTime: '09:00' }

export const WEEKDAY_NAMES = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag']

// Erinnerungszeiten des Haushalts als ein Satz, z. B. für die persönlichen
// Einstellungen, wo sie nur noch angezeigt werden.
export function describeReminderTimes(s) {
  if (!s) return ''
  return `täglich um ${s.dailyTime} Uhr, ${WEEKDAY_NAMES[s.weeklyDay].toLowerCase()}s um ${s.weeklyTime} Uhr und am ${s.monthlyDay}. des Monats um ${s.monthlyTime} Uhr`
}
