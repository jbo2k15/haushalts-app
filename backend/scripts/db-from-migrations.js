// Baut eine frische SQLite-Datenbank direkt aus den Migrationsdateien auf,
// ohne die Prisma-CLI. Gedacht für Umgebungen, in denen `prisma db push`
// nicht läuft, weil die Prisma-Engine nicht geladen werden kann (z. B.
// Claude-Code-Sitzungen in der Cloud: binaries.prisma.sh ist dort gesperrt).
//
// Eingeschaltet über DB_FROM_MIGRATIONS=1 in tests/global-setup.js und
// scripts/e2e-reset-and-seed.js. Die CI und der normale lokale Lauf bleiben
// bei `prisma db push` - so prüft die CI weiter das Schema selbst, und dieser
// Weg prüft nebenbei, dass die Migrationen zum selben Ergebnis führen.
import Database from 'better-sqlite3'
import { existsSync, readdirSync, readFileSync, unlinkSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../prisma/migrations')

export function buildDbFromMigrations(file) {
  // Auch die Begleitdateien (WAL/Journal) entfernen, sonst zieht SQLite Reste
  // einer alten Datenbank in die neue.
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    if (existsSync(file + suffix)) unlinkSync(file + suffix)
  }
  const migrations = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort() // Ordnernamen beginnen mit dem Zeitstempel -> Reihenfolge der Anwendung
  const db = new Database(file)
  try {
    for (const name of migrations) {
      db.exec(readFileSync(path.join(MIGRATIONS_DIR, name, 'migration.sql'), 'utf8'))
    }
  } finally {
    db.close()
  }
  return migrations.length
}

export const dbFromMigrationsRequested = () => process.env.DB_FROM_MIGRATIONS === '1'
