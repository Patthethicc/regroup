// Starts PostgreSQL on 127.0.0.1:5433 and keeps it running until Ctrl+C. Data is kept in dev-db/data.
import fs from 'node:fs'
import path from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'

const databaseDir = path.join(import.meta.dirname, 'data')
const db = new EmbeddedPostgres({
  databaseDir, port: 5433, user: 'synergy', password: 'synergy', persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
  onLog: () => {}, onError: (e) => e && console.error(String(e)),
})
if (!fs.existsSync(path.join(databaseDir, 'PG_VERSION'))) await db.initialise()
await db.start()
const client = db.getPgClient()
await client.connect()
for (const name of ['synergy', 'synergy_test']) {
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])
  if (!rowCount) await db.createDatabase(name)
}
await client.end()
console.log('Development database ready on 127.0.0.1:5433. Press Ctrl+C to stop it.')
