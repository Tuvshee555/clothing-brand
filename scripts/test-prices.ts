// npm run db:test-prices — gives the demo catalogue its test prices (50–500₮), free delivery and
// the matching texts in the database at DATABASE_URL. Runs once per database; running it again
// changes nothing (server/seed/test-prices.ts).
import { loadEnvConfig } from '@next/env'
import { applyTestPrices } from '../src/server/seed/test-prices'
import { withDb } from './lib/tasks'

async function main() {
  loadEnvConfig(process.cwd())
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set')
  console.log(await withDb(url, (db) => applyTestPrices(db)))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
