// Erzeugt einen Schlüssel für die Entnahme-Schnittstelle der Hühner-App
// (services/egg-withdraw.js) und gibt ihn EINMAL aus, zusammen mit der Zeile
// für die .env. In der .env steht nur der SHA-256, nie der Schlüssel selbst.
//
//   docker compose exec backend node src/scripts/egg-withdraw-key.js
//
// Der Schlüssel geht auf privatem Weg an den Betreiber der Hühner-App - nicht
// in ein Issue, nicht in einen Chat, nicht ins Repository.
import { randomBytes, createHash } from 'crypto'

const key = `he_${randomBytes(32).toString('base64url')}`
const hash = createHash('sha256').update(key).digest('hex')

console.log('Schlüssel für die Hühner-App (wird nur jetzt angezeigt):')
console.log(`  ${key}`)
console.log('')
console.log('Zeile für die .env der Haushalts-App:')
console.log(`  EGG_WITHDRAW_KEY_SHA256=${hash}`)
console.log('')
console.log('Danach das Backend neu starten (docker compose up -d). Widerruf: Zeile entfernen oder ersetzen und neu starten.')
