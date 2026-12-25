// Analog zu e2e-reset-and-seed.js, aber für die Screenshot-Aufnahme: eigene
// Wegwerf-DB (screenshot.db), damit die E2E-DB unberührt bleibt. Setzt die DB
// zurück, pusht das Schema und befüllt sie mit vorzeigbaren Inhalten
// (screenshot-seed.js).
import { execSync } from 'child_process'
import { existsSync, unlinkSync } from 'fs'
import { buildDbFromMigrations, dbFromMigrationsRequested } from './db-from-migrations.js'

for (const f of ['./screenshot.db', './screenshot.db-wal', './screenshot.db-shm']) {
  if (existsSync(f)) unlinkSync(f)
}

// Ohne Prisma-CLI (siehe scripts/db-from-migrations.js): DB_FROM_MIGRATIONS=1
if (dbFromMigrationsRequested()) {
  buildDbFromMigrations('./screenshot.db')
} else {
  execSync('npx prisma db push --force-reset --url file:./screenshot.db', {
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'test', PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION: 'ja' },
  })
}

execSync('node scripts/screenshot-seed.js', {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: 'file:./screenshot.db' },
})
