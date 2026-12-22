import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { config } from '../config.js'

let dbInstance: Database.Database | null = null

export function getDb(): Database.Database {
  if (!dbInstance) {
    return openDb(config.databasePath)
  }
  return dbInstance
}

export function openDb(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    const resolved = path.resolve(dbPath)
    fs.mkdirSync(path.dirname(resolved), { recursive: true })
    dbInstance = new Database(resolved)
  } else {
    dbInstance = new Database(':memory:')
  }
  dbInstance.pragma('journal_mode = WAL')
  dbInstance.pragma('foreign_keys = ON')
  return dbInstance
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close()
    dbInstance = null
  }
}

export function runMigrations(db = getDb()): void {
  const dir = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.resolve(dir, '../../db/migrations'),
    path.resolve(dir, '../../../db/migrations'),
    path.resolve(process.cwd(), 'db/migrations'),
    path.resolve(process.cwd(), 'server/db/migrations'),
  ]
  const migrationsDir = candidates.find((p) => fs.existsSync(p))
  if (!migrationsDir) {
    throw new Error('Migrations directory not found')
  }
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
    db.exec(sql)
  }

  // Ensure existing databases created before quest_id was added receive the column idempotently
  const cols = db.prepare(`PRAGMA table_info(staff_roster)`).all() as Array<{ name: string }>
  if (!cols.some((c) => c.name === 'quest_id')) {
    db.exec(`ALTER TABLE staff_roster ADD COLUMN quest_id TEXT REFERENCES quests(id)`)
  }
}
