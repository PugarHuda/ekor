import { timingSafeEqual } from 'node:crypto'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { address, type Address } from '@solana/kit'
import { db, q, type LeagueRow } from './db.ts'
import { plan, poolOhlcv, solanaPools, tokenCard, tokensMulti } from './coingecko.ts'
import { buildUniverse, checkLineup, RULES, type Card } from './universe.ts'
import { board, results } from './league.ts'
import * as chain from './chain.ts'

const app = new Hono()
app.use('*', cors())
app.onError((e, c) => {
  console.error(e)
  return c.json({ error: e.message }, 500)
})

const status = (l: LeagueRow, now = Date.now()) => (now < l.lock_ts ? 'open' : now < l.end_ts ? 'live' : q.result(l.id) ? 'settled' : 'ended')
const view = (l: LeagueRow) => ({
  id: l.id, name: l.name, address: l.address, entryFee: l.entry_fee, lockTs: l.lock_ts, endTs: l.end_ts, requireSgt: !!l.require_sgt,
  status: status(l), entries: q.entries(l.id).length,
})
const mustLeague = (id: string) => {
  const l = q.league(Number(id))
  if (!l) throw new Error('league not found')
  return l
}

app.get('/health', (c) => c.json({ ok: true, plan, oracle: chain.oracle.address }))
app.get('/rules', (c) => c.json(RULES))
app.get('/leagues', (c) => c.json(q.leagues().map(view)))
app.get('/leagues/:id', async (c) => {
  const l = mustLeague(c.req.param('id'))
  const pot = l.address ? (await chain.pot(address(l.address)).catch(() => 0n)).toString() : '0'
  return c.json({ ...view(l), pot, universe: JSON.parse(l.universe) as Card[] })
})
app.get('/leagues/:id/board', (c) => {
  const l = mustLeague(c.req.param('id'))
  return c.json({ status: status(l), ...board(l) })
})
app.get('/leagues/:id/results', (c) => {
  const r = q.result(mustLeague(c.req.param('id')).id)
  return r ? c.body(r.body, 200, { 'content-type': 'application/json' }) : c.json({ error: 'not settled' }, 404)
})

// Card details and a mini chart for the draft screen.
app.get('/token/:addr', async (c) => {
  // Only draft-pool tokens: the path goes to CoinGecko on our key, so no arbitrary input.
  const t = c.req.param('addr')
  const card = q.leagues().flatMap((l) => JSON.parse(l.universe) as Card[]).find((x) => x.token === t)
  if (!card) return c.json({ error: 'token tidak ada di draft pool' }, 404)
  const [info, chart] = await Promise.all([tokenCard(card.token), poolOhlcv(card.pool, 7)])
  return c.json({ ...info, chart })
})

// Seeker Genesis Token check on mainnet: a Token-2022 NFT whose mint is a member of the SGT group.
const SGT_GROUP = 'GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te'
const MAINNET = process.env.MAINNET_RPC_URL ?? 'https://api.mainnet-beta.solana.com'
const rpcCall = async (method: string, params: unknown[]) =>
  (await (await fetch(MAINNET, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result
app.get('/sgt/:owner', async (c) => {
  const owner = address(c.req.param('owner'))
  const accs = await rpcCall('getTokenAccountsByOwner', [owner, { programId: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' }, { encoding: 'jsonParsed' }])
  const mints: string[] = (accs?.value ?? []).map((a: any) => a.account.data.parsed.info).filter((i: any) => i.tokenAmount.amount === '1' && i.tokenAmount.decimals === 0).map((i: any) => i.mint)
  if (!mints.length) return c.json({ sgt: false })
  const infos = await rpcCall('getMultipleAccounts', [mints.slice(0, 100), { encoding: 'jsonParsed' }])
  const i = (infos?.value ?? []).findIndex((m: any) => m?.data?.parsed?.info?.extensions?.some((e: any) => e.extension === 'tokenGroupMember' && e.state.group === SGT_GROUP))
  return c.json(i < 0 ? { sgt: false } : { sgt: true, mint: mints[i] })
})

// Gasless transactions: the server builds and co-signs, the wallet adds the player's signature.
app.post('/leagues/:id/enter-tx', async (c) => {
  const l = mustLeague(c.req.param('id'))
  const { player, picks, captain } = await c.req.json<{ player: string; picks: string[]; captain: number }>()
  if (status(l) !== 'open') return c.json({ error: 'liga sudah terkunci' }, 400)
  const invalid = checkLineup(picks, captain, JSON.parse(l.universe))
  if (invalid) return c.json({ error: invalid }, 400)
  // ponytail: no per-wallet sponsorship budget. The drain is capped by max_entries per league (rent ~0.002 SOL
  // each); mainnet leagues require an SGT, one entry per Seeker. Add a signed-nonce + per-IP budget if abused.
  const tx = await chain.enterTx(address(l.address!), address(player), picks.map((p) => address(p)), captain)
  return c.json({ tx })
})
app.post('/leagues/:id/claim-tx', async (c) => {
  const l = mustLeague(c.req.param('id'))
  const { entry, player } = await c.req.json<{ entry: string; player: string }>()
  const r = q.result(l.id)
  if (!r) return c.json({ error: 'belum ada hasil' }, 400)
  const body = JSON.parse(r.body)
  const w = body.winners.find((x: any) => x.entry === entry)
  if (!w) return c.json({ error: 'entry ini tidak menang' }, 400)
  const rebuilt = results(l, BigInt(body.pot), l.end_ts)
  if (Buffer.from(rebuilt.root).toString('hex') !== r.root) return c.json({ error: 'hasil tidak cocok dengan root onchain' }, 500)
  const proof = rebuilt.proof(entry)
  return c.json({ tx: await chain.claimTx(address(l.address!), address(entry), address(player), BigInt(w.amount), proof), amount: w.amount })
})

// Called by the app right after a successful enter, so the board updates before the next sync.
app.post('/leagues/:id/sync', async (c) => {
  await syncEntries(mustLeague(c.req.param('id')))
  return c.json({ ok: true })
})

// --- admin ---
app.use('/admin/*', async (c, next) => {
  const want = Buffer.from(`Bearer ${process.env.ADMIN_TOKEN ?? ''}`)
  const got = Buffer.from(c.req.header('authorization') ?? '')
  if (!process.env.ADMIN_TOKEN || got.length !== want.length || !timingSafeEqual(got, want)) return c.json({ error: 'unauthorized' }, 401)
  await next()
})
app.post('/admin/leagues', async (c) => {
  const b = await c.req.json<{ name: string; lockInMin: number; durationMin: number; entryFee?: string; requireSgt?: boolean; maxEntries?: number; sponsorPot?: string }>()
  const universe = buildUniverse(await solanaPools())
  if (universe.length < 15) return c.json({ error: `draft pool terlalu kecil (${universe.length})` }, 503)
  const mint = process.env.MINT ? address(process.env.MINT) : null
  if (!mint) return c.json({ error: 'MINT not set' }, 500)
  const now = Date.now()
  const id = (q.leagues()[0]?.id ?? 0) + 1
  const lockTs = now + b.lockInMin * 60_000
  const endTs = lockTs + b.durationMin * 60_000
  const league = await chain.createLeague({
    id: BigInt(id), mint, entryFee: BigInt(b.entryFee ?? '0'), lockTs, endTs, disputeSecs: Number(process.env.DISPUTE_SECS ?? 600),
    maxEntries: b.maxEntries ?? 200, requireSgt: !!b.requireSgt,
  })
  db.prepare('INSERT INTO leagues (id, name, address, entry_fee, lock_ts, end_ts, require_sgt, universe, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, b.name, league, b.entryFee ?? '0', lockTs, endTs, b.requireSgt ? 1 : 0, JSON.stringify(universe), now)
  if (b.sponsorPot) await chain.fundLeague(league, BigInt(b.sponsorPot))
  await snapshot()
  return c.json(view(q.league(id)!))
})

// --- jobs ---
async function snapshot() {
  const now = Date.now()
  const tokens = new Set<string>()
  for (const l of q.leagues()) if (now < l.end_ts + 3_600_000) for (const c of JSON.parse(l.universe) as Card[]) tokens.add(c.token)
  if (!tokens.size) return
  const data = await tokensMulti([...tokens])
  for (const [t, o] of data) q.snap(t, now, o.price, o.liq)
}

async function syncEntries(l: LeagueRow) {
  if (!l.address) return
  for (const e of await chain.entriesOf(address(l.address)))
    q.upsertEntry({ league_id: l.id, entry: e.entry, player: e.player, picks: JSON.stringify(e.picks), captain: e.captain })
}

async function settleDue() {
  const now = Date.now()
  for (const l of q.leagues()) {
    if (now < l.end_ts || q.result(l.id) || !l.address) continue
    await syncEntries(l)
    const r = results(l, await chain.pot(address(l.address)), now)
    const tx = await chain.settle(address(l.address), r.root, new Uint8Array(r.hash))
    db.prepare('INSERT INTO results (league_id, root, body, hash, tx) VALUES (?, ?, ?, ?, ?)').run(l.id, Buffer.from(r.root).toString('hex'), r.body, r.hash.toString('hex'), tx)
    console.log(`settled league ${l.id}: ${r.winners.length} winners, tx ${tx}`)
  }
}

const every = (ms: number, fn: () => Promise<unknown>, name: string) => {
  const run = () => fn().catch((e) => console.error(`[${name}]`, e.message))
  run()
  setInterval(run, ms)
}
const SNAP_MS = Number(process.env.SNAPSHOT_MS ?? 5 * 60_000)
every(SNAP_MS, snapshot, 'snapshot')
every(60_000, async () => { for (const l of q.leagues()) if (status(l) !== 'settled') await syncEntries(l) }, 'sync')
every(60_000, settleDue, 'settle')

const port = Number(process.env.PORT ?? 8787)
serve({ fetch: app.fetch, port }, () => console.log(`ekor server on :${port} (coingecko ${plan}, oracle ${chain.oracle.address})`))
