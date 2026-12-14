import { serve } from '@hono/node-server'
import { app, tick } from './app.ts'
import { plan } from './coingecko.ts'
import { oracle } from './chain.ts'

// Long-running server for local development and any always-on host: runs the jobs on a timer.
setInterval(tick, Number(process.env.SNAPSHOT_MS ?? 5 * 60_000))
tick()

const port = Number(process.env.PORT ?? 8787)
serve({ fetch: app.fetch, port }, () => console.log(`ekor server on :${port} (coingecko ${plan}, oracle ${oracle.address})`))
