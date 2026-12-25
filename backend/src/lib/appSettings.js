import prisma from './prisma.js'

// Haushaltsweite Einstellungen (Singleton-Zeile, siehe schema.prisma
// "AppSettings"). Fehlt die Zeile, gelten die sicheren Standardwerte.

// Selbst-Registrierung: standardmäßig AUS. Solange der Haushalt vollständig
// ist, gibt es so keinen öffentlich erreichbaren Weg, Konten anzulegen. Ein
// Admin schaltet sie in der Verwaltung (Haushalt → Personen) vorübergehend ein.
export async function isRegistrationEnabled() {
  const settings = await prisma.appSettings.findUnique({ where: { id: 'singleton' } })
  return settings?.registrationEnabled === true
}

export async function setRegistrationEnabled(enabled) {
  await prisma.appSettings.upsert({
    where: { id: 'singleton' },
    update: { registrationEnabled: enabled },
    create: { id: 'singleton', registrationEnabled: enabled },
  })
  return { registrationEnabled: enabled }
}

// Regenschwelle für wetterabhängige Aufgaben. null heißt: in der Verwaltung
// wurde noch nichts gesetzt; den Rückfall auf ENV und Standard kennt
// services/weather.js.
export async function getStoredRainThresholdMM() {
  const settings = await prisma.appSettings.findUnique({ where: { id: 'singleton' } })
  return settings?.weatherRainThresholdMM ?? null
}

export async function setStoredRainThresholdMM(thresholdMM) {
  await prisma.appSettings.upsert({
    where: { id: 'singleton' },
    update: { weatherRainThresholdMM: thresholdMM },
    create: { id: 'singleton', weatherRainThresholdMM: thresholdMM },
  })
}
