// Runs synchronously before the e2e backend server starts (see
// frontend/playwright.config.js webServer command): reset the throwaway
// e2e.db, push the schema, then seed it. Kept as one sequential script so
// Playwright's webServer can't race a concurrent globalSetup against the
// server process touching the same file.
import { execSync } from 'child_process'
import { existsSync, unlinkSync } from 'fs'
import { buildDbFromMigrations, dbFromMigrationsRequested } from './db-from-migrations.js'

// Auch die WAL-Sidecar-Dateien mit entfernen (entstehen durch journal_mode=WAL,
// das der echte Server beim Start setzt) - sonst kann eine alte -wal-Datei
// Reste in die frische DB ziehen.
for (const f of ['./e2e.db', './e2e.db-wal', './e2e.db-shm', './e2e-emails.jsonl']) {
  if (existsSync(f)) unlinkSync(f)
}

// Ohne Prisma-CLI (siehe scripts/db-from-migrations.js): DB_FROM_MIGRATIONS=1
if (dbFromMigrationsRequested()) {
  buildDbFromMigrations('./e2e.db')
} else {
  execSync('npx prisma db push --force-reset --url file:./e2e.db', {
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'test', PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION: 'ja' },
  })
}

execSync('node scripts/e2e-seed.js', {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: 'file:./e2e.db' },
})
