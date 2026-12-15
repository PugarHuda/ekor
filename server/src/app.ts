import { timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { address, type Address } from '@solana/kit'
import { q, type LeagueRow } from './db.ts'
import { plan, poolOhlcv, solanaPools, tokenCard, tokensMulti } from './coingecko.ts'
import { buildUniverse, checkLineup, RULES, type Card } from './universe.ts'
import { board, END_WINDOW, results, START_WINDOW } from './league.ts'
import * as chain from './chain.ts'

export const app = new Hono()
app.use('*', cors())
app.onError((e, c) => {
  console.error(e)
  return c.json({ error: e.message }, 500)
})

const status = async (l: LeagueRow, now = Date.now()) => (now < l.lock_ts ? 'open' : now < l.end_ts ? 'live' : (await q.result(l.id)) ? 'settled' : 'ended')
const view = async (l: LeagueRow) => ({
  id: l.id, name: l.name, address: l.address, entryFee: l.entry_fee, lockTs: l.lock_ts, endTs: l.end_ts, requireSgt: !!l.require_sgt,
  status: await status(l), entries: (await q.entries(l.id)).length,
})
const mustLeague = async (id: string) => {
  const l = await q.league(Number(id))
  if (!l) throw new Error('league not found')
  return l
}

app.get('/health', (c) => c.json({ ok: true, plan, oracle: chain.oracle.address }))
app.get('/rules', (c) => c.json(RULES))
app.get('/leagues', async (c) => c.json(await Promise.all((await q.leagues()).map(view))))
app.get('/leagues/:id', async (c) => {
  const l = (await mustLeague(c.req.param('id')))
  const pot = l.address ? (await chain.pot(address(l.address)).catch(() => 0n)).toString() : '0'
  return c.json({ ...(await view(l)), pot, universe: JSON.parse(l.universe) as Card[] })
})
app.get('/leagues/:id/board', async (c) => {
  const l = await mustLeague(c.req.param('id'))
  const b = await board(l)
  return c.json({ status: await status(l), rows: b.rows, owned: b.owned, index: b.index })
})
// Every 15-minute snapshot behind a league's scores, so anyone can re-run the scoring (score.ts) and check the root.
app.get('/leagues/:id/snapshots', async (c) => {
  const l = await mustLeague(c.req.param('id'))
  const universe: Card[] = JSON.parse(l.universe)
  const to = Math.min(Date.now(), l.end_ts)
  const snapshots = Date.now() < l.lock_ts ? [] : await q.snapsOf(universe.map((u) => u.token), l.lock_ts, to)
  return c.json({ league: l.id, lock_ts: l.lock_ts, end_ts: l.end_ts, start_window: START_WINDOW, end_window: END_WINDOW, snapshots })
})
app.get('/leagues/:id/results', async (c) => {
  const r = await q.result((await mustLeague(c.req.param('id'))).id)
  return r ? c.body(r.body, 200, { 'content-type': 'application/json' }) : c.json({ error: 'not settled' }, 404)
})

// Token card: safety data and a 7-day chart. Draft-pool tokens come with their salary and tier; any other
// Solana mint (scanned from a QR code) gets the same safety card.
// Scans of tokens outside the draft pool share the API key with the scoring snapshots, so they get a small
// global budget per minute and misses are remembered: a flood of scans can't starve snapshot().
// The cap is global on purpose: it protects the snapshot budget, at the cost of one heavy scanner slowing others.
// ponytail: per-instance counters; per-IP limits and Redis/Upstash if scans ever get busy.
const SCANS_PER_MIN = 30
let scanWindow = 0, scans = 0
const unknown = new Map<string, number>() // mint -> when CoinGecko said it has no such token
app.get('/token/:addr', async (c) => {
  let t: string
  try {
    t = address(c.req.param('addr'))
  } catch {
    return c.json({ error: 'not a Solana token address' }, 400)
  }
  const card = (await q.leagues()).reverse().flatMap((l) => JSON.parse(l.universe) as Card[]).find((x) => x.token === t) ?? null
  if (!card) {
    if (Date.now() - (unknown.get(t) ?? 0) < 3_600_000) return c.json({ error: 'CoinGecko has no Solana token at this address' }, 404)
    const minute = Math.floor(Date.now() / 60_000)
    if (minute !== scanWindow) (scanWindow = minute), (scans = 0)
    if (++scans > SCANS_PER_MIN) return c.json({ error: 'Too many token checks right now. Try again in a minute.' }, 429)
  }
  const info = await tokenCard(t)
  if (!info.symbol && !card) {
    if (!info.missing) return c.json({ error: 'CoinGecko is busy. Try again in a moment.' }, 503) // don't remember outages
    if (unknown.size > 5000) unknown.clear()
    unknown.set(t, Date.now())
    return c.json({ error: 'CoinGecko has no Solana token at this address' }, 404)
  }
  const pool = card?.pool ?? info.topPool
  return c.json({ ...info, chart: pool ? await poolOhlcv(pool, 7) : [], card })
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
  const l = (await mustLeague(c.req.param('id')))
  const { player, picks, captain } = await c.req.json<{ player: string; picks: string[]; captain: number }>()
  if ((await status(l)) !== 'open') return c.json({ error: 'league is locked' }, 400)
  const invalid = checkLineup(picks, captain, JSON.parse(l.universe))
  if (invalid) return c.json({ error: invalid }, 400)
  // ponytail: no per-wallet sponsorship budget. The drain is capped by max_entries per league (rent ~0.002 SOL
  // each); mainnet leagues require an SGT, one entry per Seeker. Add a signed-nonce + per-IP budget if abused.
  const tx = await chain.enterTx(address(l.address!), address(player), picks.map((p) => address(p)), captain)
  return c.json({ tx })
})
app.post('/leagues/:id/claim-tx', async (c) => {
  const l = (await mustLeague(c.req.param('id')))
  const { entry, player } = await c.req.json<{ entry: string; player: string }>()
  const r = await q.result(l.id)
  if (!r) return c.json({ error: 'not settled yet' }, 400)
  const body = JSON.parse(r.body)
  const w = body.winners.find((x: any) => x.entry === entry)
  if (!w) return c.json({ error: 'this entry did not win' }, 400)
  const rebuilt = await results(l, BigInt(body.pot), l.end_ts, true)
  if (Buffer.from(rebuilt.root).toString('hex') !== r.root) return c.json({ error: 'results do not match the onchain root' }, 500)
  const proof = rebuilt.proof(entry)
  return c.json({ tx: await chain.claimTx(address(l.address!), address(entry), address(player), BigInt(w.amount), proof), amount: w.amount })
})

// Called by the app right after a successful enter, so the board updates before the next sync.
app.post('/leagues/:id/sync', async (c) => {
  await syncEntries((await mustLeague(c.req.param('id'))))
  return c.json({ ok: true })
})

// --- admin and cron, both behind a bearer secret ---
const bearer = (secret: string | undefined) => async (c: any, next: () => Promise<void>) => {
  const want = Buffer.from(`Bearer ${secret ?? ''}`)
  const got = Buffer.from(c.req.header('authorization') ?? '')
  if (!secret || got.length !== want.length || !timingSafeEqual(got, want)) return c.json({ error: 'unauthorized' }, 401)
  await next()
}
app.use('/admin/*', bearer(process.env.ADMIN_TOKEN))
// Serverless has no timers: GitHub Actions calls this every 5 minutes.
app.post('/cron', bearer(process.env.CRON_SECRET), async (c) => c.json(await tick()))
type NewLeague = { name: string; lockInMin: number; durationMin: number; entryFee?: string; requireSgt?: boolean; maxEntries?: number; sponsorPot?: string }

export async function openLeague(b: NewLeague) {
  const universe = buildUniverse(await solanaPools())
  if (universe.length < 15) throw new Error(`draft pool too small (${universe.length})`)
  const mint = process.env.MINT ? address(process.env.MINT) : null
  if (!mint) throw new Error('MINT not set')
  const now = Date.now()
  // Ids are per authority onchain: skip any whose PDA already exists (e.g. created from another database).
  let id = Math.max(0, ...(await q.leagues()).map((l) => l.id)) + 1
  while (await chain.accountExists(await chain.leaguePda(BigInt(id)))) id++
  const lockTs = now + b.lockInMin * 60_000
  const endTs = lockTs + b.durationMin * 60_000
  const league = await chain.createLeague({
    id: BigInt(id), mint, entryFee: BigInt(b.entryFee ?? '0'), lockTs, endTs, disputeSecs: Number(process.env.DISPUTE_SECS ?? 600),
    maxEntries: b.maxEntries ?? 200, requireSgt: !!b.requireSgt,
  })
  await q.addLeague({ id, name: b.name, address: league, entry_fee: b.entryFee ?? '0', lock_ts: lockTs, end_ts: endTs, require_sgt: b.requireSgt ? 1 : 0, universe: JSON.stringify(universe), created_at: now })
  if (b.sponsorPot) await chain.fundLeague(league, BigInt(b.sponsorPot))
  await snapshot()
  return (await q.league(id))!
}

app.post('/admin/leagues', async (c) => {
  try {
    return c.json(await view(await openLeague(await c.req.json<NewLeague>())))
  } catch (e: any) {
    return c.json({ error: e.message }, 503)
  }
})

// Keeps one league open for drafting: opens the next an hour before the current one locks.
// ponytail: AUTO_LEAGUE_POT mints the pot from the demo mint (devnet); on mainnet a sponsor funds it.
// Two ticks at the same instant could open two leagues; the 15-min schedule makes that unlikely.
async function rollover() {
  const pot = process.env.AUTO_LEAGUE_POT
  if (!pot) return
  const leagues = await q.leagues()
  if (leagues.some((l) => l.lock_ts > Date.now() + 3_600_000)) return
  await openLeague({ name: `Weekly League #${leagues.length + 1}`, lockInMin: 24 * 60, durationMin: 7 * 24 * 60, sponsorPot: pot })
}

// --- jobs ---
export async function snapshot() {
  const now = Date.now()
  const tokens = new Set<string>()
  for (const l of await q.leagues()) if (now < l.end_ts + 3_600_000) for (const c of JSON.parse(l.universe) as Card[]) tokens.add(c.token)
  if (!tokens.size) return
  const data = await tokensMulti([...tokens])
  await q.snaps([...data].map(([token, o]) => ({ token, ts: now, price: o.price, liq: o.liq })))
}

async function syncEntries(l: LeagueRow) {
  if (!l.address) return
  for (const e of await chain.entriesOf(address(l.address)))
    await q.upsertEntry({ league_id: l.id, entry: e.entry, player: e.player, picks: JSON.stringify(e.picks), captain: e.captain })
}

async function settleOne(l: LeagueRow, allowGaps = false) {
  await syncEntries(l)
  const r = await results(l, await chain.pot(address(l.address!)), Date.now(), allowGaps)
  const tx = await chain.settle(address(l.address!), r.root, new Uint8Array(r.hash))
  await q.addResult(l.id, { root: Buffer.from(r.root).toString('hex'), body: r.body, hash: r.hash.toString('hex'), tx })
  console.log(`settled league ${l.id}: ${r.winners.length} winners, tx ${tx}`)
}

async function settleDue() {
  const now = Date.now()
  for (const l of await q.leagues()) {
    if (now < l.end_ts || (await q.result(l.id)) || !l.address) continue
    // One league's problem never blocks the others; a data gap waits for an admin decision.
    await settleOne(l).catch((e) => console.error(`league ${l.id} not settled: ${e.message}`))
  }
}

// Settles a league whose windows have gaps, after an admin has looked at them. The gaps are published with the results.
app.post('/admin/leagues/:id/settle', async (c) => {
  const l = await mustLeague(c.req.param('id'))
  if (Date.now() < l.end_ts || (await q.result(l.id)) || !l.address) return c.json({ error: 'league is not due for settlement' }, 409)
  const { allowGaps } = await c.req.json<{ allowGaps?: boolean }>().catch(() => ({ allowGaps: false }))
  await settleOne(l, !!allowGaps)
  return c.json(JSON.parse((await q.result(l.id))!.body))
})

// One pass of every job: snapshot prices, sync entries from chain, settle ended leagues.
export async function tick() {
  const out: Record<string, string> = {}
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn()
      out[name] = 'ok'
    } catch (e: any) {
      console.error(`[${name}]`, e.message)
      out[name] = e.message
    }
  }
  await step('snapshot', snapshot)
  await step('sync', async () => {
    for (const l of await q.leagues()) if ((await status(l)) !== 'settled') await syncEntries(l)
  })
  await step('settle', settleDue)
  await step('rollover', rollover)
  return out
}
