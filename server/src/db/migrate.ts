import { closeDb, openDb, runMigrations } from './index.js'
import { config } from '../config.js'

const db = openDb(config.databasePath)
runMigrations(db)
console.log(`Migrations applied to ${config.databasePath}`)
closeDb()
