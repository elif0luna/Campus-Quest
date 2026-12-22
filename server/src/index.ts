import { createApp } from './app.js'
import { config } from './config.js'
import { openDb, runMigrations } from './db/index.js'
import { seedDb } from './db/seed.js'

const db = openDb(config.databasePath)
runMigrations(db)
seedDb(db)

const app = createApp()
app.listen(config.port, () => {
  console.log(`Swiggy Campus Quests API listening on http://localhost:${config.port} (mode=${config.swiggyMode})`)
})
