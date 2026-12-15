import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { address, getPublicKeyFromAddress, signatureBytes, verifySignature, type Address } from '@solana/kit'
import { q, type Format, type LeagueRow } from './db.ts'
import { plan, poolForm, poolOhlcv, solanaPools, tokenCard, tokensMulti } from './coingecko.ts'
import { buildUniverse, checkBench, checkLineup, randomTeam, RULES, type Card } from './universe.ts'
import { board, END_WINDOW, history, radar, results, START_WINDOW } from './league.ts'
import * as chain from './chain.ts'
import { badgePng, cardPng, type CardData } from './card.ts'
import { BADGE, mintBadge, type BadgeKind } from './badges.ts'
import { pushEnabled, sendPush } from './push.ts'
import { BOT, telegramEnabled, tgSend } from './telegram.ts'

export const app = new Hono()
app.use('*', cors())
app.onError((e, c) => {
  console.error(e)
  if (e instanceof SyntaxError) return c.json({ error: 'the request body is not valid JSON' }, 400)
  return c.json({ error: e.message }, e.message === 'league not found' ? 404 : 500)
})

const status = async (l: LeagueRow, now = Date.now()) => (now < l.lock_ts ? 'open' : now < l.end_ts ? 'live' : (await q.result(l.id)) ? 'settled' : 'ended')
const view = async (l: LeagueRow) => ({
  id: l.id, name: l.name, address: l.address, entryFee: l.entry_fee, lockTs: l.lock_ts, endTs: l.end_ts, requireSgt: !!l.require_sgt || !!l.seeker,
  status: await status(l), entries: (await q.entries(l.id)).length, format: l.format ?? 'top3', private: !!l.private,
  seeker: !!l.seeker, sponsor: l.sponsor ?? null,
})
// A private league answers only to its invite key (carried by its QR code and share link), so ids can't be guessed.
const mustLeague = async (id: string, key?: string | null, admin = false) => {
  const l = /^\d{1,9}$/.test(id) ? await q.league(Number(id)) : undefined
  if (!l || (l.private && !admin && key !== l.invite)) throw new Error('league not found')
  return l
}
const leagueOf = (c: any) => mustLeague(c.req.param('id'), c.req.query('k'))
// A network's identity for rate limits, hashed (x-real-ip is set by Vercel's edge, not by the client).
const netOf = (c: any) => createHash('sha256').update(c.req.header('x-real-ip') ?? 'local').digest('hex').slice(0, 16)

app.get('/health', (c) => c.json({ ok: true, plan, oracle: chain.oracle.address }))
app.get('/rules', (c) => c.json(RULES))
// Public list: weekly leagues only. Player-made leagues are reached by invite (QR, link) or from your record.
app.get('/leagues', async (c) => c.json(await Promise.all((await q.leagues()).filter((l) => !l.private).map(view))))

// Anyone with a wallet can open a private league for friends. The oracle pays the rent, so creation is
// rate-limited per creator and overall; the devnet pot is minted from the stand-in SKR mint.
// ponytail: per-instance queue; the counts live in the database. A creator signature if this ever leaves devnet.
let creating: Promise<unknown> = Promise.resolve()
const FORMATS: Record<Format, { maxEntries: number }> = { top3: { maxEntries: 50 }, winner: { maxEntries: 50 }, fifty: { maxEntries: 50 }, duel: { maxEntries: 2 } }
app.post('/leagues', async (c) => {
  const b = await c.req.json<{ creator?: string; name?: string; format?: Format; startsInMin?: number; days?: number; entryFee?: string; ts?: number; signed?: string }>().catch(() => ({}) as any)
  let creator: string
  try {
    creator = address(String(b.creator))
  } catch {
    return c.json({ error: 'connect a wallet first' }, 400)
  }
  // Signed by the creator's wallet, so nobody can use up another wallet's daily league or claim its Pro limits.
  if (!(await signedAction('create', creator, b.ts, b.signed))) return c.json({ error: 'sign the request with your wallet' }, 401)
  const name = String(b.name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 32)
  if (name.length < 3) return c.json({ error: 'give the league a name of at least 3 characters' }, 400)
  const format = (b.format ?? 'top3') as Format
  if (!FORMATS[format]) return c.json({ error: 'unknown format' }, 400)
  const startsInMin = Math.round(Number(b.startsInMin)), days = Math.round(Number(b.days))
  // Entry fees in (devnet) SKR, 6 decimals: the fees are the pot.
  const entryFee = ['0', '10000000', '50000000'].includes(String(b.entryFee ?? '0')) ? String(b.entryFee ?? '0') : null
  if (entryFee === null) return c.json({ error: 'entry fee must be free, 10 or 50 SKR' }, 400)
  if (!(startsInMin >= 30 && startsInMin <= 2 * 1440) || !(days >= 1 && days <= 7)) return c.json({ error: 'start within 30 min to 2 days, run 1 to 7 days' }, 400)
  const recent = (await q.leagues()).filter((l) => l.private && l.created_at > Date.now() - 86_400_000)
  // Ekor Pro: up to ten private leagues a day instead of one.
  const perDay = (await q.proUntil(creator)) > Date.now() ? 10 : 1
  if (recent.filter((l) => l.creator === creator).length >= perDay) return c.json({ error: perDay > 1 ? 'ten new leagues per day with Ekor Pro' : 'one new league per wallet per day (ten with Ekor Pro)' }, 429)
  if (recent.length >= 40) return c.json({ error: 'Ekor has opened enough leagues today. Try again tomorrow.' }, 429)
  // One creation at a time, re-checking the limits inside, so parallel requests can't slip past them.
  const ip = c.req.header('x-real-ip') ?? 'local' // set by Vercel's edge, not by the client
  const createPrivate = async () => {
    if ((await q.hit(`create:${createHash('sha256').update(ip).digest('hex').slice(0, 16)}`, 86_400_000)) > (perDay > 1 ? 10 : 3)) throw new Error('too many new leagues from one network today') // the request is wallet-signed, so Pro's ten a day are real
    const recent = (await q.leagues()).filter((l) => l.private && l.created_at > Date.now() - 86_400_000)
    if (recent.filter((l) => l.creator === creator).length >= perDay || recent.length >= 40) throw new Error('league limit reached for today')
    // No house pot by default: a league of your own wallets must not be a way to farm it. PRIVATE_LEAGUE_POT opts in.
    return openLeague({ name, lockInMin: startsInMin, durationMin: days * 1440, sponsorPot: process.env.PRIVATE_LEAGUE_POT, entryFee, maxEntries: FORMATS[format].maxEntries, format, private: true, creator })
  }
  try {
    const l = await (creating = creating.catch(() => null).then(createPrivate)) as LeagueRow
    return c.json({ ...(await view(l)), invite: l.invite })
  } catch (e: any) {
    return c.json({ error: e.message }, 503)
  }
})

// A player's record across every league they entered: finishes, podiums, and the weekly streak.
app.get('/players/:addr', async (c) => {
  const player = c.req.param('addr')
  const leagues = await q.leagues() // newest first
  const played = []
  for (const l of leagues) {
    if (l.private) continue // private leagues stay private; the app remembers its own
    const entries = await q.entries(l.id)
    if (!entries.some((e) => e.player === player)) continue
    const b = await board(l)
    const i = b.rows.findIndex((r) => r.player === player)
    played.push({ ...(await view(l)), rank: i + 1, of: b.rows.length, score: b.rows[i].score, vsIndex: b.index ? Math.round((b.rows[i].score - b.index.score) * 10) / 10 : null, rugs: b.rows[i].tokens.filter((t: { kept: number }) => t.kept < 20).length })
  }
  const done = played.filter((p) => p.status === 'settled' || p.status === 'ended')
  const weekly = leagues.filter((l) => !l.private && l.lock_ts <= Date.now())
  let streak = 0 // consecutive weekly leagues entered, counting back from the latest one that has locked
  for (const l of weekly) if (played.some((p) => p.id === l.id)) streak++; else break
  // Badges are earned in finished leagues only.
  const badges = [
    done.some((p) => p.rank === 1) && 'Winner',
    done.some((p) => p.rank <= 3) && 'Podium',
    done.some((p) => (p.vsIndex ?? -1) > 0) && 'Beat the Index',
    done.some((p) => p.rugs === 0) && 'Rug dodger',
    streak >= 3 && `${streak}-week streak`,
  ].filter(Boolean)
  const nfts = (await q.badgesOf(player)).filter((x) => x.mint).map((x) => ({ kind: x.kind, title: BADGE[x.kind as BadgeKind].title, league: x.league_name, mint: x.mint }))
  return c.json({ player, played, nfts, stats: { leagues: played.length, best: done.length ? Math.min(...done.map((p) => p.rank)) : null, podiums: done.filter((p) => p.rank <= 3).length, streak }, badges })
})
app.get('/leagues/:id', async (c) => {
  const l = (await leagueOf(c))
  const pot = l.address ? (await chain.pot(address(l.address)).catch(() => 0n)).toString() : '0'
  // Dispute state for settled leagues: when the window closes and whether a challenge is open.
  let dispute = null
  if (l.address && (await q.result(l.id))) {
    const [acc, challenge] = await Promise.all([chain.leagueAccount(address(l.address)), chain.challengeOf(address(l.address))])
    dispute = { until: (Number(acc.data.settledAt) + Number(acc.data.disputeSecs)) * 1000, challenge }
  }
  return c.json({ ...(await view(l)), pot, universe: JSON.parse(l.universe) as Card[], dispute })
})
app.get('/leagues/:id/board', async (c) => {
  const l = await leagueOf(c)
  const [b, demo] = await Promise.all([board(l), q.demoPlayers()])
  return c.json({ status: await status(l), rows: b.rows.map((r) => ({ ...r, demo: demo.get(r.player) ?? null })), owned: b.owned, index: b.index })
})
// Every 15-minute snapshot behind a league's scores, so anyone can re-run the scoring (score.ts) and check the root.
app.get('/leagues/:id/snapshots', async (c) => {
  const l = await leagueOf(c)
  const universe: Card[] = JSON.parse(l.universe)
  const to = Math.min(Date.now(), l.end_ts)
  const snapshots = Date.now() < l.lock_ts ? [] : await q.snapsOf(universe.map((u) => u.token), l.lock_ts, to)
  return c.json({ league: l.id, lock_ts: l.lock_ts, end_ts: l.end_ts, start_window: START_WINDOW, end_window: END_WINDOW, snapshots })
})
// Share card for one entry: /card/<league>/<entry>.png is the picture, /s/<league>/<entry> the page that unfurls on X.
async function cardData(id: string, entry: string, key?: string): Promise<CardData | null> {
  const l = await mustLeague(id, key)
  const b = await board(l)
  const i = b.rows.findIndex((r) => r.entry === entry)
  if (i < 0) return null
  const r = b.rows[i]
  const tiers = new Map((JSON.parse(l.universe) as Card[]).map((c) => [c.token, c]))
  const open = Date.now() < l.lock_ts
  const vs = !open && b.index ? r.score - b.index.score : null
  return {
    league: l.name,
    headline: open ? 'Locked in' : `#${i + 1} of ${b.rows.length}`,
    sub: open ? 'Five long shots, picked before the draft closed' : vs == null ? `${r.score.toFixed(1)} points` : vs >= 0 ? `${r.score.toFixed(1)} pts, beating the Ekor Index by ${vs.toFixed(1)}` : `${r.score.toFixed(1)} pts, ${Math.abs(vs).toFixed(1)} behind the Ekor Index`,
    picks: r.picks.map((p, k) => ({ symbol: tiers.get(p)?.symbol ?? '?', tier: tiers.get(p)?.tier ?? 'menengah', points: open ? null : r.tokens[k]?.total ?? null, captain: k === r.captain })),
  }
}
app.get('/card/:id/:file', async (c) => {
  const d = await cardData(c.req.param('id'), c.req.param('file').replace(/\.png$/, ''), c.req.query('k'))
  if (!d) return c.json({ error: 'entry not found' }, 404)
  return c.body(new Uint8Array(cardPng(d)), 200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=600' })
})
app.get('/s/:id/:entry', async (c) => {
  const { id, entry } = c.req.param()
  const k = c.req.query('k')
  const d = await cardData(id, entry, k)
  if (!d) return c.text('Entry not found', 404)
  const base = new URL(c.req.url).origin
  const q_ = k ? `?k=${encodeURIComponent(k).replace(/'/g, '%27')}` : ''
  const img = `${base}/card/${id}/${entry}.png${q_}`
  const title = d.headline === 'Locked in' ? `My five long shots for ${d.league} on Ekor` : `${d.headline} in ${d.league} on Ekor`
  const esc = (s: string) => s.replace(/[<>&"]/g, (ch) => `&#${ch.charCodeAt(0)};`)
  return c.html(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(d.sub)}"><meta property="og:image" content="${img}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${img}">
<meta property="fc:frame" content="vNext"><meta property="fc:frame:image" content="${img}"><meta property="fc:frame:image:aspect_ratio" content="1.91:1">
<meta property="fc:frame:button:1" content="Open the league"><meta property="fc:frame:button:1:action" content="link"><meta property="fc:frame:button:1:target" content="${base}/s/${id}/${entry}${q_}">
<meta property="fc:frame:button:2" content="Get Ekor for Android"><meta property="fc:frame:button:2:action" content="link"><meta property="fc:frame:button:2:target" content="https://github.com/PugarHuda/ekor/releases/latest">
<meta name="fc:miniapp" content='${JSON.stringify({ version: '1', imageUrl: img, button: { title: 'See the team', action: { type: 'launch_miniapp', name: 'Ekor', url: `${base}/s/${id}/${entry}${q_}` } } })}'>
<style>body{margin:0;background:#0F3D2E;color:#F1EEDF;font:18px system-ui;display:grid;place-items:center;min-height:100vh}main{max-width:640px;padding:24px}img{width:100%;border-radius:8px}a{color:#FFCC33;font-weight:700}</style></head>
<body><main><img src="${img}" alt="${esc(title)}"><p>${esc(d.sub)}</p>
<p><a href="ekor://league/${id}${q_}">Open this league in Ekor</a> · <a href="https://github.com/PugarHuda/ekor/releases/latest">Get the Android app</a></p></main></body></html>`)
})

// What an independent verifier needs to recompute a settled league, keyed by its onchain address: the draft
// pool, the settled pot and format, and every snapshot in the start and end windows. Picks it reads from chain.
// No names or invite keys; for a private league, the players who entered through its key (also visible onchain).
app.get('/verify/:address', async (c) => {
  const l = (await q.leagues()).find((x) => x.address === c.req.param('address'))
  const r = l && (await q.result(l.id))
  if (!l || !r) return c.json({ error: 'not settled' }, 404)
  const universe: Card[] = JSON.parse(l.universe)
  const tokens = universe.map((u) => u.token)
  const [start, end] = await Promise.all([q.snapsOf(tokens, l.lock_ts, l.lock_ts + START_WINDOW), q.snapsOf(tokens, l.end_ts - END_WINDOW, l.end_ts)])
  return c.json({
    lock_ts: l.lock_ts, end_ts: l.end_ts, start_window: START_WINDOW, end_window: END_WINDOW, format: l.format ?? 'top3',
    pot: JSON.parse(r.body).pot, universe: universe.map((u) => ({ token: u.token, tier: u.tier, cost: u.cost, pool: u.pool })),
    invited: l.private ? [...(await q.invited(l.id))] : null, snapshots: [...start, ...end],
  })
})

// Hall of survivors: across every weekly league that has locked, the tokens that kept at least half their
// liquidity most often. Built from the same Rug Radar numbers.
app.get('/survivors', async (c) => {
  const by = new Map<string, { token: string; symbol: string; image: string | null; tier: string; leagues: number; survived: number; kept: number }>()
  for (const l of (await q.leagues()).filter((x) => !x.private && x.lock_ts <= Date.now())) {
    for (const t of (await radar(l)).tokens) {
      const s = by.get(t.token) ?? { token: t.token, symbol: t.symbol, image: t.image, tier: t.tier, leagues: 0, survived: 0, kept: 0 }
      s.leagues++
      if (t.kept >= 50) s.survived++
      s.kept += Math.min(t.kept, 200)
      by.set(t.token, s)
    }
  }
  const list = [...by.values()].map((s) => ({ ...s, kept: Math.round(s.kept / s.leagues) })).sort((a, b) => b.survived - a.survived || b.kept - a.kept)
  return c.json(list.slice(0, 15))
})

// The app icon, which wallets show in their connect screen (Seeker Connect identity: https://ekor-api.vercel.app + this path).
app.get('/ekor-icon.png', async (c) => c.body(new Uint8Array(readFileSync(join(process.cwd(), 'fonts', 'ekor-icon.png'))), 200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' }))

// Badge NFT metadata (the uri stored onchain) and its picture.
const API_ORIGIN = process.env.PUBLIC_API_URL ?? 'https://ekor-api.vercel.app'
app.get('/badges/:file', async (c) => {
  const [id, ext] = c.req.param('file').split('.')
  const b = await q.badge(Number(id) || 0)
  if (!b) return c.json({ error: 'no such badge' }, 404)
  const k = BADGE[b.kind as BadgeKind]
  if (ext === 'png') return c.body(new Uint8Array(badgePng(k.title, b.league_name, k.line)), 200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' })
  return c.json({
    name: `Ekor ${k.title}`, symbol: 'EKOR', description: `${k.line} in ${b.league_name}, a weekly fantasy league for long-tail Solana tokens. Powered by CoinGecko API.`,
    image: `${API_ORIGIN}/badges/${b.id}.png`, attributes: [{ trait_type: 'Badge', value: k.title }, { trait_type: 'League', value: b.league_name }],
  })
})

// Rug Radar for one league, or for the newest league when id is "latest".
app.get('/radar/:id', async (c) => {
  const id = c.req.param('id')
  const weekly = (await q.leagues()).filter((x) => !x.private)
  // The longest-running league has the most to show: the latest that locked, or else the oldest still drafting.
  const l = id === 'latest' ? weekly.find((x) => x.lock_ts <= Date.now()) ?? [...weekly].sort((a, b) => a.created_at - b.created_at)[0] : await mustLeague(id, c.req.query('k'))
  if (!l) return c.json({ error: 'no league yet' }, 404)
  return c.json(await radar(l))
})
app.get('/leagues/:id/history/:entry', async (c) => c.json(await history(await leagueOf(c), c.req.param('entry'))))
app.get('/leagues/:id/results', async (c) => {
  const r = await q.result((await leagueOf(c)).id)
  return r ? c.body(r.body, 200, { 'content-type': 'application/json' }) : c.json({ error: 'not settled' }, 404)
})

// Token card: safety data and a 7-day chart. Draft-pool tokens come with their salary and tier; any other
// Solana mint (scanned from a QR code) gets the same safety card.
// Scans of tokens outside the draft pool share the API key with the scoring snapshots, so they get a small
// global budget per minute and misses are remembered: a flood of scans can't starve snapshot().
// The cap is global on purpose: it protects the snapshot budget, at the cost of one heavy scanner slowing others.
// The counters live in the database (q.hit), so every server instance shares them.
const SCANS_PER_MIN = 30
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
    if ((await q.hit('scan', 60_000)) > SCANS_PER_MIN) return c.json({ error: 'Too many token checks right now. Try again in a minute.' }, 429)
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
async function sgtOf(owner: Address): Promise<string | null> {
  const accs = await rpcCall('getTokenAccountsByOwner', [owner, { programId: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' }, { encoding: 'jsonParsed' }])
  const mints: string[] = (accs?.value ?? []).map((a: any) => a.account.data.parsed.info).filter((i: any) => i.tokenAmount.amount === '1' && i.tokenAmount.decimals === 0).map((i: any) => i.mint)
  if (!mints.length) return null
  const infos = await rpcCall('getMultipleAccounts', [mints.slice(0, 100), { encoding: 'jsonParsed' }])
  const i = (infos?.value ?? []).findIndex((m: any) => m?.data?.parsed?.info?.extensions?.some((e: any) => e.extension === 'tokenGroupMember' && e.state.group === SGT_GROUP))
  return i < 0 ? null : mints[i]
}
app.get('/sgt/:owner', async (c) => {
  const owner = mintOf(c.req.param('owner'))
  if (!owner) return c.json({ error: 'not a Solana address' }, 400)
  const mint = await sgtOf(owner)
  return c.json(mint ? { sgt: true, mint } : { sgt: false })
})

// Gasless transactions: the server builds and co-signs, the wallet adds the player's signature.
app.post('/leagues/:id/enter-tx', async (c) => {
  const l = (await leagueOf(c))
  const { player, picks, captain, bench } = await c.req.json<{ player: string; picks: string[]; captain: number; bench?: string }>()
  if ((await status(l)) !== 'open') return c.json({ error: 'league is locked' }, 400)
  const invalid = checkLineup(picks, captain, JSON.parse(l.universe)) ?? (bench ? checkBench(bench, picks, JSON.parse(l.universe)) : null)
  if (invalid) return c.json({ error: invalid }, 400)
  // Sponsored entries are budgeted per network, so one person can't fill a free league with throwaway wallets.
  // The Seeker Cup goes further: one entry per Seeker Genesis Token, checked onchain.
  try { address(String(player)) } catch { return c.json({ error: 'connect a wallet first' }, 400) }
  if ((await q.hit(`enter:${netOf(c)}`, 86_400_000)) > 12) return c.json({ error: 'twelve entries per day from one network' }, 429)
  // Seeker Cup: one entry per Seeker Genesis Token. SGTs live on mainnet, so on devnet the server checks the
  // wallet's mainnet SGT; on mainnet the program checks it itself (require_sgt, sgt.rs).
  if (l.seeker) {
    const sgt = await sgtOf(address(player))
    if (!sgt) return c.json({ error: 'The Seeker Cup is for Seeker owners: no Seeker Genesis Token in this wallet' }, 403)
    if (!(await q.claimSeeker(l.id, sgt, player))) return c.json({ error: 'This Seeker Genesis Token is already in the Seeker Cup' }, 403)
  }
  const tx = await chain.enterTx(address(l.address!), address(player), picks.map((p) => address(p)), captain, bench ? address(bench) : undefined)
  if (l.private) await q.invite(l.id, player)
  return c.json({ tx })
})
app.post('/leagues/:id/claim-tx', async (c) => {
  const l = (await leagueOf(c))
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

// Dispute posted results: a sponsored transaction that moves the bond from the player's wallet into the vault.
// The written reason is hashed onchain and kept here so the oracle (and anyone) can read it.
app.post('/leagues/:id/challenge-tx', async (c) => {
  const l = await leagueOf(c)
  const { player, reason } = await c.req.json<{ player: string; reason: string }>()
  const text = String(reason ?? '').trim().slice(0, 500)
  if (text.length < 10) return c.json({ error: 'say in a sentence what looks wrong' }, 400)
  if (!(await q.result(l.id))) return c.json({ error: 'not settled yet' }, 400)
  try { address(String(player)) } catch { return c.json({ error: 'connect a wallet first' }, 400) }
  // Only players in the league can dispute it, so an outsider can't freeze everyone's claims for free.
  if (!(await q.entries(l.id)).some((e) => e.player === player)) return c.json({ error: 'only players in this league can challenge it' }, 403)
  if ((await q.hit(`challenge:${netOf(c)}`, 86_400_000)) > 3) return c.json({ error: 'too many challenges from one network today' }, 429)
  const hash = new Uint8Array(createHash('sha256').update(text).digest())
  await q.addChallengeReason(l.id, player, text)
  return c.json({ tx: await chain.challengeTx(address(l.address!), address(player), hash) })
})

// Solana Actions (Blinks): enter a public weekly league from a link on X, with a quick pick or five tickers.
// Same sponsored enter transaction as the app; the wallet adds the player's signature.
const DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'
const actionHeaders = { 'X-Action-Version': '2.4', 'X-Blockchain-Ids': DEVNET }
app.use('/actions/*', cors({ origin: '*', allowMethods: ['GET', 'POST', 'OPTIONS'], allowHeaders: ['Content-Type', 'Authorization', 'Content-Encoding', 'Accept-Encoding', 'X-Action-Version', 'X-Blockchain-Ids'], exposeHeaders: ['X-Action-Version', 'X-Blockchain-Ids'] }))
app.get('/actions.json', (c) => c.json({ rules: [{ pathPattern: '/actions/**', apiPath: '/actions/**' }] }))
app.get('/actions/league/:id', async (c) => {
  const l = await mustLeague(c.req.param('id'))
  const open = (await status(l)) === 'open'
  return c.json({
    type: 'action',
    icon: 'https://raw.githubusercontent.com/PugarHuda/ekor/main/store/icon-512.png',
    title: `${l.name} on Ekor`,
    description: `Draft five long-tail Solana tokens; the ones still standing after the week win. Closes in ${Math.max(0, Math.round((l.lock_ts - Date.now()) / 3_600_000))}h. Powered by CoinGecko API.`,
    label: 'Enter',
    disabled: !open,
    error: open ? undefined : { message: 'The draft for this league has closed.' },
    links: {
      actions: [
        { type: 'transaction', label: 'Quick pick', href: `/actions/league/${l.id}?pick=quick` },
        { type: 'transaction', label: 'Enter with my five', href: `/actions/league/${l.id}?tickers={tickers}`, parameters: [{ name: 'tickers', label: 'Five tickers, first is captain (e.g. FIONA, ZEC, ...)', required: true }] },
      ],
    },
  }, 200, actionHeaders)
})
app.post('/actions/league/:id', async (c) => {
  const l = await mustLeague(c.req.param('id'))
  const fail = (message: string) => c.json({ message }, 400, actionHeaders)
  if ((await status(l)) !== 'open') return fail('The draft for this league has closed.')
  let player: string
  try {
    player = address(String((await c.req.json<{ account?: string }>()).account))
  } catch {
    return fail('No wallet account in the request.')
  }
  const universe: Card[] = JSON.parse(l.universe)
  let team: { picks: string[]; captain: number } | null
  const tickers = c.req.query('tickers')
  if (tickers) {
    const bySymbol = new Map(universe.map((u) => [u.symbol.toUpperCase(), u.token]))
    const picks = tickers.split(/[\s,]+/).filter(Boolean).map((t) => bySymbol.get(t.toUpperCase().replace(/^\$/, '')) ?? `?${t}`)
    const unknown = picks.filter((p) => p.startsWith('?'))
    if (unknown.length) return fail(`Not in this week's draft pool: ${unknown.map((u) => u.slice(1)).join(', ')}`)
    team = { picks, captain: 0 }
  } else team = randomTeam(universe)
  const invalid = team ? checkLineup(team.picks, team.captain, universe) : 'no legal team in this pool'
  if (invalid) return fail(`That team doesn't work: ${invalid}.`)
  const symbols = team!.picks.map((p) => universe.find((u) => u.token === p)!.symbol).join(', ')
  if ((await q.hit(`enter:${netOf(c)}`, 86_400_000)) > 12) return c.json({ message: 'Twelve entries per day from one network.' }, 429)
  const transaction = await chain.enterTx(address(l.address!), address(player), team!.picks.map((p) => address(p)), team!.captain)
  return c.json({ type: 'transaction', transaction, message: `Entered ${l.name} with ${symbols} (captain ${symbols.split(', ')[0]}). Open Ekor to follow your team.` }, 200, actionHeaders)
})

// League chat, for players in the league. Each message is signed by the player's wallet over
// "Ekor chat / league / time / text", so nobody can post as someone else or replay an old message.
// Wallets return a signed payload: the bare 64-byte signature, or the message with the signature before or after it.
export async function signedBy(player: string, msg: Uint8Array, payload: Uint8Array) {
  const key = await getPublicKeyFromAddress(address(player))
  if (payload.length < 64) return false
  const candidates = payload.length === 64 ? [payload] : [payload.slice(0, 64), payload.slice(-64)]
  for (const sig of candidates) if (await verifySignature(key, signatureBytes(sig), msg).catch(() => false)) return true
  return false
}
// Wallet-signed requests ("Ekor create", "Ekor faucet"): the first line names the action, so a signature for one
// can't be replayed as another, and the time keeps it to five minutes.
export const actionMessage = (action: string, player: string, ts: number) => new TextEncoder().encode(`Ekor ${action}\nplayer:${player}\nts:${ts}`)
const signedAction = async (action: string, player: string, ts: unknown, signed: unknown) =>
  Math.abs(Date.now() - Number(ts)) <= 5 * 60_000 && (await signedBy(player, actionMessage(action, player, Number(ts)), new Uint8Array(Buffer.from(String(signed ?? ''), 'base64'))).catch(() => false))
export const chatMessage = (league: number, ts: number, text: string) => new TextEncoder().encode(`Ekor chat\nleague:${league}\nts:${ts}\n${text}`)
app.get('/leagues/:id/chat', async (c) => c.json(await q.chat((await leagueOf(c)).id)))
app.post('/leagues/:id/chat', async (c) => {
  const l = await leagueOf(c)
  const b = await c.req.json<{ player: string; text: string; ts: number; signed: string }>().catch(() => null)
  const text = String(b?.text ?? '').trim().slice(0, 280)
  if (!b || !text) return c.json({ error: 'say something' }, 400)
  if (Math.abs(Date.now() - Number(b.ts)) > 5 * 60_000) return c.json({ error: 'message too old, send it again' }, 400)
  if (!(await q.entries(l.id)).some((e) => e.player === b.player)) return c.json({ error: 'only players in this league can chat' }, 403)
  if (!(await signedBy(b.player, chatMessage(l.id, Number(b.ts), text), new Uint8Array(Buffer.from(String(b.signed), 'base64')))))
    return c.json({ error: 'signature does not match' }, 401)
  // A signed message counts once: its time must be newer than the player's last one (the unique index backs this up).
  if (Number(b.ts) <= Number(await q.lastSaidAt(l.id, b.player))) return c.json({ error: 'this message was already sent' }, 409)
  if ((await q.hit(`chat:${b.player}`, 10_000)) > 1) return c.json({ error: 'one message every 10 seconds' }, 429)
  await q.say(l.id, b.player, text, Number(b.ts))
  return c.json({ ok: true })
})

// The app registers its FCM device token for the wallet it plays with, signed by that wallet over
// "Ekor push / player / time / token", so nobody can bind a device to someone else's alerts.
export const pushMessage = (player: string, ts: number, token: string) => new TextEncoder().encode(`Ekor push\nplayer:${player}\nts:${ts}\n${token}`)
app.post('/push/register', async (c) => {
  const b = await c.req.json<{ player?: string; token?: string; ts?: number; signed?: string }>().catch(() => ({}) as any)
  let player: string
  try {
    player = address(String(b.player))
  } catch {
    return c.json({ error: 'bad player' }, 400)
  }
  const token = String(b.token ?? '')
  if (!/^[\w:-]{20,4096}$/.test(token)) return c.json({ error: 'bad token' }, 400) // FCM tokens: letters, digits, _ - :
  if (Math.abs(Date.now() - Number(b.ts)) > 5 * 60_000) return c.json({ error: 'registration too old, try again' }, 400)
  if (!(await signedBy(player, pushMessage(player, Number(b.ts), token), new Uint8Array(Buffer.from(String(b.signed ?? ''), 'base64')))))
    return c.json({ error: 'signature does not match' }, 401)
  await q.pushToken(token, player)
  return c.json({ ok: true, push: pushEnabled })
})

// Late swap: replace one pick before the draft closes, keeping the lineup legal (bench included).
app.post('/leagues/:id/swap-tx', async (c) => {
  const l = await leagueOf(c)
  const { player, index, token } = await c.req.json<{ player: string; index: number; token: string }>()
  if ((await status(l)) !== 'open') return c.json({ error: 'league is locked' }, 400)
  const e = (await q.entries(l.id)).find((x) => x.player === player)
  if (!e) return c.json({ error: 'no team in this league' }, 404)
  const picks: string[] = JSON.parse(e.picks)
  if (!(index >= 0 && index < picks.length)) return c.json({ error: 'bad pick' }, 400)
  const next = picks.map((p, i) => (i === index ? token : p))
  const universe: Card[] = JSON.parse(l.universe)
  const invalid = checkLineup(next, e.captain, universe) ?? (e.bench ? checkBench(e.bench, next, universe) : null)
  if (invalid) return c.json({ error: invalid }, 400)
  return c.json({ tx: await chain.swapTx(address(l.address!), address(e.entry), address(player), index, address(token)) })
})

// Devnet faucet for the stand-in SKR, so leagues with entry fees can be played: 100 SKR, once a day per wallet,
// at most 300 a day in total (each new token account costs the oracle a little rent).
let fauceting: Promise<unknown> = Promise.resolve()
app.post('/faucet', async (c) => {
  if (process.env.RPC_URL?.includes('mainnet')) return c.json({ error: 'devnet only' }, 404)
  const b = await c.req.json<{ player?: string; ts?: number; signed?: string }>().catch(() => ({}) as any)
  let player: string
  try {
    player = address(String(b.player))
  } catch {
    return c.json({ error: 'connect a wallet first' }, 400)
  }
  // Signed by the wallet, so nobody can use up someone else's daily top-up.
  if (!(await signedAction('faucet', player, b.ts, b.signed))) return c.json({ error: 'sign the request with your wallet' }, 401)
  const net = netOf(c)
  // Check and claim in one queue, so parallel requests can't slip past the limits.
  const claim = async () => {
    const day = Date.now() - 86_400_000
    if (await q.faucetSince(day, player)) return 'one top-up per day'
    if ((await q.hit(`faucet:${net}`, 86_400_000)) > 5) return 'five top-ups per day from one network'
    if ((await q.faucetSince(day)) >= 300) return 'the faucet is empty for today'
    await q.faucet(player)
    return null
  }
  const refused = await (fauceting = fauceting.catch(() => null).then(claim))
  if (refused) return c.json({ error: refused }, 429)
  await chain.mintDemo(address(process.env.MINT!), address(player), 100_000_000n)
  return c.json({ ok: true, amount: '100000000' })
})

// Telegram: a signed request returns a one-time link to the bot; the webhook (secret path) ties the chat to the wallet.
app.post('/telegram/link', async (c) => {
  if (!telegramEnabled) return c.json({ error: 'Telegram alerts are not set up' }, 503)
  const b = await c.req.json<{ player?: string; ts?: number; signed?: string }>().catch(() => ({}) as any)
  let player: string
  try {
    player = address(String(b.player))
  } catch {
    return c.json({ error: 'bad player' }, 400)
  }
  if (Math.abs(Date.now() - Number(b.ts)) > 5 * 60_000) return c.json({ error: 'request too old, try again' }, 400)
  const msg = new TextEncoder().encode(`Ekor telegram\nplayer:${player}\nts:${Number(b.ts)}`)
  if (!(await signedBy(player, msg, new Uint8Array(Buffer.from(String(b.signed ?? ''), 'base64'))))) return c.json({ error: 'signature does not match' }, 401)
  const code = randomBytes(12).toString('base64url')
  await q.tgCode(code, player)
  return c.json({ url: `https://t.me/${BOT}?start=${code}` })
})
app.post('/telegram/webhook/:secret', async (c) => {
  const want = Buffer.from(process.env.TELEGRAM_WEBHOOK_SECRET ?? '')
  const got = Buffer.from(c.req.param('secret'))
  if (!want.length || got.length !== want.length || !timingSafeEqual(got, want)) return c.json({ ok: false }, 404)
  const u = await c.req.json<any>().catch(() => null)
  const chat = u?.message?.chat?.id, text = String(u?.message?.text ?? '')
  if (!chat) return c.json({ ok: true })
  const [cmd, arg] = text.trim().split(/\s+/)
  if (cmd === '/start' && arg) {
    const player = await q.tgUseCode(arg)
    if (!player) await tgSend(chat, 'That link has expired. Open Ekor and tap "Get alerts on Telegram" again.')
    else {
      await q.tgLink(String(chat), player)
      await tgSend(chat, `Linked to ${player.slice(0, 4)}…${player.slice(-4)}. You'll get Ekor rug, rank and settle alerts here. Send /stop to turn them off.`)
    }
  } else if (cmd === '/stop') {
    await q.tgUnlink(String(chat))
    await tgSend(chat, 'Alerts are off for this chat.')
  } else await tgSend(chat, 'Ekor sends your league alerts here. Link a wallet from the app: Get alerts on Telegram.')
  return c.json({ ok: true })
})

// Called by the app right after a successful enter, so the board updates before the next sync.
app.post('/leagues/:id/sync', async (c) => {
  await syncEntries((await leagueOf(c)))
  return c.json({ ok: true })
})

// --- Ekor Pro: 50 devnet SKR for 30 days of earlier rug alerts and more private leagues ---
const PRO_PRICE = 50_000_000n, PRO_DAYS = 30
app.get('/pro/:player', async (c) => {
  const until = await q.proUntil(c.req.param('player'))
  return c.json({ active: until > Date.now(), until, price: PRO_PRICE.toString(), days: PRO_DAYS, perks: ['Rug alerts at 25% liquidity lost, not 50%', 'Ten private leagues a day, not one'] })
})
app.post('/pro/tx', async (c) => {
  const b = await c.req.json<{ player?: string }>().catch(() => ({}) as any)
  let player: Address
  try { player = address(String(b.player)) } catch { return c.json({ error: 'connect a wallet first' }, 400) }
  return c.json({ tx: await chain.proTx(player, address(process.env.MINT!), PRO_PRICE), amount: PRO_PRICE.toString() })
})
app.post('/pro/confirm', async (c) => {
  const b = await c.req.json<{ player?: string; sig?: string }>().catch(() => ({}) as any)
  let player: Address
  try { player = address(String(b.player)) } catch { return c.json({ error: 'connect a wallet first' }, 400) }
  const sig = String(b.sig ?? '')
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(sig)) return c.json({ error: 'not a transaction signature' }, 400)
  if (!(await chain.paidPro(sig, player, address(process.env.MINT!), PRO_PRICE))) return c.json({ error: 'no Ekor Pro payment from this wallet in that transaction' }, 400)
  if (!(await q.addPro(sig, player, PRO_DAYS))) return c.json({ error: 'this payment was already counted' }, 409)
  return c.json({ active: true, until: await q.proUntil(player) })
})

// --- Rug Radar data API, for wallets, launchpads and bots: an API key from Ekor, 120 requests a minute ---
app.use('/v1/*', async (c, next) => {
  const key = c.req.header('x-api-key') ?? ''
  const hash = createHash('sha256').update(key).digest('hex')
  if (!key || !(await q.apiKey(hash))) return c.json({ error: 'send an Ekor API key in the x-api-key header' }, 401)
  if ((await q.hit(`api:${hash.slice(0, 16)}`, 60_000)) > 120) return c.json({ error: '120 requests a minute per key' }, 429)
  await next()
})
const mintOf = (s: string) => { try { return address(s) } catch { return null } }
app.get('/v1/token/:addr', async (c) => {
  const t = mintOf(c.req.param('addr'))
  if (!t) return c.json({ error: 'not a Solana token address' }, 400)
  const [info, snaps] = await Promise.all([tokenCard(t), q.history(t, Date.now() - 7 * 86_400_000)])
  const first = snaps[0], last = snaps[snaps.length - 1]
  return c.json({ ...info, token: t, liquidityKept7d: first?.liq ? Math.round((last.liq / first.liq) * 100) : null, snapshots: snaps.length })
})
app.get('/v1/history/:addr', async (c) => {
  const t = mintOf(c.req.param('addr'))
  if (!t) return c.json({ error: 'not a Solana token address' }, 400)
  const days = Math.min(30, Math.max(1, Number(c.req.query('days')) || 7))
  return c.json({ token: t, every: '15 minutes', snapshots: (await q.history(t, Date.now() - days * 86_400_000)).map(({ ts, price, liq }) => ({ ts, price, liq })) })
})

// --- public pages: what the dApp Store listing links to ---
const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{margin:0;background:#0F3D2E;color:#F1EEDF;font:17px/1.55 system-ui,sans-serif}main{max-width:44rem;margin:0 auto;padding:2rem 1.25rem}a{color:#FFCC33}h1,h2{line-height:1.15}h1{font-size:2.4rem}</style></head><body><main>${body}</main></body></html>`
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const md = (src: string) => src.split(/\n{2,}/).map((b) => {
  const t = esc(b.trim()).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\[(.+?)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>')
  if (t.startsWith('# ')) return `<h1>${t.slice(2)}</h1>`
  if (t.startsWith('## ')) return `<h2>${t.slice(3)}</h2>`
  if (/^- /m.test(t)) return `<ul>${t.split(/\n- ?/).map((x) => x.replace(/^- /, '')).filter(Boolean).map((x) => `<li>${x}</li>`).join('')}</ul>`
  return `<p>${t.replace(/\n/g, ' ')}</p>`
}).join('\n')
// Digital Asset Links: ties this domain (the app's wallet identity) to the signed APK, so wallets can verify Ekor.
app.get('/.well-known/assetlinks.json', (c) => c.json([{
  relation: ['delegate_permission/common.handle_all_urls'],
  target: { namespace: 'android_app', package_name: 'fun.ekor.app', sha256_cert_fingerprints: ['03:4A:B0:2B:17:6D:15:19:D4:16:12:01:44:3D:F5:C7:A3:1F:3C:C9:96:9C:F0:F2:82:F8:8A:75:07:99:DF:BD'] },
}]))
const legal = (f: string) => readFileSync(join(process.cwd(), 'legal', f), 'utf8')
app.get('/privacy', (c) => c.html(page('Ekor privacy policy', md(legal('PRIVACY.md')))))
app.get('/terms', (c) => c.html(page('Ekor terms of use', md(legal('TERMS.md')))))
app.get('/', (c) => c.html(page('Ekor: a weekly fantasy league for long-tail Solana tokens', `<h1>Ekor</h1>
<p>Draft five long-tail Solana tokens. The ones still standing after seven days win the pot. Every pick is scored on CoinGecko data and written to Solana.</p>
<p><a href="https://github.com/PugarHuda/ekor/releases/latest">Download the Android app</a> · <a href="https://github.com/PugarHuda/ekor">Source code</a></p>
<p>Questions or problems: <a href="https://github.com/PugarHuda/ekor/issues">open an issue</a>.</p>
<p><a href="/privacy">Privacy policy</a> · <a href="/terms">Terms of use</a></p>
<p>Data powered by <a href="https://www.coingecko.com/en/api/?utm_source=ekor&amp;utm_medium=referral">CoinGecko API</a>.</p>`)))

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
type NewLeague = { name: string; lockInMin: number; durationMin: number; entryFee?: string; requireSgt?: boolean; maxEntries?: number; sponsorPot?: string; format?: Format; private?: boolean; creator?: string }

export async function openLeague(b: NewLeague) {
  const universe = buildUniverse(await solanaPools())
  if (universe.length < 15) throw new Error(`draft pool too small (${universe.length})`)
  for (let i = 0; i < universe.length; i += 8) // form figures, 8 pools at a time
    await Promise.all(universe.slice(i, i + 8).map(async (c) => (c.form = await poolForm(c.pool).catch(() => []))))
  const mint = process.env.MINT ? address(process.env.MINT) : null
  if (!mint) throw new Error('MINT not set')
  const now = Date.now()
  // Ids are per authority onchain: skip any whose PDA already exists (e.g. created from another database).
  let id = Math.max(0, ...(await q.leagues()).map((l) => l.id)) + 1
  while (await chain.accountExists(await chain.leaguePda(BigInt(id)))) id++
  const lockTs = now + b.lockInMin * 60_000
  const endTs = lockTs + b.durationMin * 60_000
  const league = await chain.createLeague({
    id: BigInt(id), mint, entryFee: BigInt(b.entryFee ?? '0'), lockTs, endTs, disputeSecs: Number(process.env.DISPUTE_SECS ?? 86_400),
    maxEntries: b.maxEntries ?? 200, requireSgt: !!b.requireSgt,
  })
  await q.addLeague({ id, name: b.name, address: league, entry_fee: b.entryFee ?? '0', lock_ts: lockTs, end_ts: endTs, require_sgt: b.requireSgt ? 1 : 0, universe: JSON.stringify(universe), created_at: now, format: b.format ?? 'top3', private: b.private ? 1 : 0, creator: b.creator ?? null, invite: b.private ? randomBytes(9).toString('base64url') : null })
  if (b.sponsorPot) await chain.fundLeague(league, BigInt(b.sponsorPot))
  await snapshot()
  return (await q.league(id))!
}

app.post('/admin/leagues/:id/sponsor', async (c) => {
  const b = await c.req.json<{ name?: string | null }>().catch(() => ({}) as any)
  const name = b.name ? String(b.name).trim().slice(0, 40) : null
  const l = await mustLeague(c.req.param('id'), null, true)
  await q.setSponsor(l.id, name)
  return c.json(await view((await q.league(l.id))!))
})
app.post('/admin/demo-players', async (c) => {
  const b = await c.req.json<{ players?: { player: string; label: string }[] }>().catch(() => ({}) as any)
  for (const p of b.players ?? []) await q.addDemoPlayer(address(p.player), String(p.label).slice(0, 30))
  return c.json({ ok: true, count: (await q.demoPlayers()).size })
})
app.post('/admin/api-keys', async (c) => {
  const b = await c.req.json<{ name?: string }>().catch(() => ({}) as any)
  const name = String(b.name ?? '').trim().slice(0, 60)
  if (!name) return c.json({ error: 'name the key holder' }, 400)
  const key = `ekor_${randomBytes(24).toString('base64url')}`
  await q.addApiKey(createHash('sha256').update(key).digest('hex'), name)
  return c.json({ key, name }) // shown once; only its hash is stored
})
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
  const weekly = leagues.filter((l) => !l.private && !l.seeker)
  if (!weekly.some((l) => l.lock_ts > Date.now() + 3_600_000))
    await openLeague({ name: `Weekly League #${weekly.length + 1}`, lockInMin: 24 * 60, durationMin: 7 * 24 * 60, sponsorPot: pot })
  // The Seeker Cup runs beside it: one entry per Seeker Genesis Token, so wallets can't be farmed for the pot.
  const cups = leagues.filter((l) => l.seeker)
  if (!cups.some((l) => l.lock_ts > Date.now() + 3_600_000)) {
    const cup = await openLeague({ name: `Seeker Cup #${cups.length + 1}`, lockInMin: 24 * 60, durationMin: 7 * 24 * 60, sponsorPot: pot, requireSgt: !!process.env.RPC_URL?.includes('mainnet') })
    await q.setSeeker(cup.id)
  }
}

// --- jobs ---
export async function snapshot() {
  const now = Date.now()
  const tokens = new Set<string>()
  for (const l of await q.leagues()) if (now < l.end_ts + 3_600_000) for (const c of JSON.parse(l.universe) as Card[]) tokens.add(c.token)
  if (!tokens.size) return
  const data = await tokensMulti([...tokens])
  const ts = Date.now() // stamped after the fetch, so a slow fetch can't land inside a window that was already scored
  await q.snaps([...data].map(([token, o]) => ({ token, ts, price: o.price, liq: o.liq })))
}

async function syncEntries(l: LeagueRow) {
  if (!l.address) return
  // A private league's PDA is public onchain, so anyone could call `enter` directly. Only entries from players who
  // came through the invite key count. ponytail: an oracle co-signature on enter would enforce this onchain.
  // The same for the Seeker Cup on devnet: only entries whose Seeker Genesis Token the server checked count.
  const invited = l.private ? await q.invited(l.id) : l.seeker && !l.require_sgt ? await q.seekerPlayers(l.id) : null
  const benches = await chain.benchesOf(address(l.address))
  for (const e of await chain.entriesOf(address(l.address)))
    if (!invited || invited.has(e.player))
      await q.upsertEntry({ league_id: l.id, entry: e.entry, player: e.player, picks: JSON.stringify(e.picks), captain: e.captain, bench: benches.get(e.entry) ?? null })
}

async function settleOne(l: LeagueRow, allowGaps = false) {
  await syncEntries(l)
  // Payouts leave room for Ekor's 5% of the entry fees, taken right after the results are posted.
  const rake = await chain.rakeOf(address(l.address!))
  const r = await results(l, (await chain.pot(address(l.address!))) - rake.pending, Date.now(), allowGaps)
  const tx = await chain.settle(address(l.address!), r.root, new Uint8Array(r.hash))
  await chain.takeRake(address(l.address!)).catch((e) => console.error(`league ${l.id} rake: ${e.message}`))
  await q.addResult(l.id, { root: Buffer.from(r.root).toString('hex'), body: r.body, hash: r.hash.toString('hex'), tx })
  // The oracle is one of the verifiers; the independent CI verifier (and the admin key if needed) add theirs.
  await chain.attest(address(l.address!)).catch((e) => console.error(`league ${l.id} not attested: ${e.message}`))
  await awardBadges(l).catch((e) => console.error(`league ${l.id} badges: ${e.message}`))
  await recap(l).catch((e) => console.error(`league ${l.id} recap: ${e.message}`))
  console.log(`settled league ${l.id}: ${r.winners.length} winners, tx ${tx}`)
}

// Push alerts for players with a registered device: a pick losing half its liquidity, a new rank, a settled league.
async function pushAlerts() {
  const tokens = pushEnabled ? await q.pushTokens() : []
  const chats = telegramEnabled ? await q.tgChats() : []
  if (!tokens.length && !chats.length) return
  const pros = await q.proPlayers()
  const byPlayer = new Map<string, string[]>()
  for (const t of tokens) byPlayer.set(t.player, [...(byPlayer.get(t.player) ?? []), t.token])
  const chatsOf = new Map<string, string[]>()
  for (const t of chats) chatsOf.set(t.player, [...(chatsOf.get(t.player) ?? []), t.chat])
  const send = async (player: string, title: string, body: string, league: number) => {
    for (const token of byPlayer.get(player) ?? [])
      if (!(await sendPush(token, title, body, { league: String(league) }).catch(() => true))) await q.dropPushToken(token)
    for (const chat of chatsOf.get(player) ?? []) await tgSend(chat, `${title}\n${body}`).catch(() => false)
  }
  for (const l of await q.leagues()) {
    const st = await status(l)
    if (st === 'open' || Date.now() > l.end_ts + 3 * 86_400_000) continue
    const b = await board(l)
    // Registration isn't signed, so a private league is never named in a push.
    const name = l.private ? 'your private league' : l.name
    for (const [i, r] of b.rows.entries()) {
      if (!byPlayer.has(r.player) && !chatsOf.has(r.player)) continue
      if (st === 'live') {
        for (const t of r.tokens.filter((t: { kept: number }) => t.kept < (pros.has(r.player) ? 75 : 50))) // Pro hears it earlier
          if (await q.pushOnce(r.player, l.id, `drain:${t.token}`))
            await send(r.player, `${t.symbol} lost ${100 - t.kept}% of its liquidity`, t.kept < 20 ? `It counts as a rug now. ${name}` : `Below 20% it counts as a rug and costs 60 points. ${name}`, l.id)
        if (await q.pushOnce(r.player, l.id, `rank:${i + 1}`) && i + 1 <= 3)
          await send(r.player, `You're #${i + 1} in ${name}`, `${r.score.toFixed(1)} points${b.index ? `, Ekor Index ${b.index.score.toFixed(1)}` : ''}.`, l.id)
      }
      if (st === 'settled' && (await q.pushOnce(r.player, l.id, 'settled')))
        await send(r.player, `${name} is settled`, `You finished #${i + 1}. Open Ekor to see the results${i < 3 ? ' and claim your prize' : ''}.`, l.id)
    }
  }
}

// A challenge the oracle didn't answer in time: close it so claims go ahead (results stand, bond refunded).
async function expireDue() {
  for (const l of await q.leagues()) {
    if (!l.address || !(await q.result(l.id))) continue
    const ch = await chain.challengeOf(address(l.address))
    if (ch && !ch.resolved && Date.now() >= ch.openedAt + 2 * 86_400_000)
      await chain.expireChallenge(address(l.address)).catch((e) => console.error(`league ${l.id} challenge not expired: ${e.message}`))
  }
}

// Weekly recap for the league's players who linked Telegram: the podium, the worst rug and the best survivor.
async function recap(l: LeagueRow) {
  if (!telegramEnabled) return
  const b = await board(l, l.end_ts)
  const players = new Set(b.rows.map((r) => r.player))
  const chats = (await q.tgChats()).filter((c) => players.has(c.player))
  if (!chats.length) return
  const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`
  const podium = b.rows.filter((r) => !r.invalid).slice(0, 3).map((r, i) => `${i + 1}. ${short(r.player)}  ${r.score.toFixed(1)}`).join('\n')
  const picked = b.rows.flatMap((r) => r.tokens as { symbol: string; kept: number; ret: number }[])
  const rug = [...picked].sort((x, y) => x.kept - y.kept)[0]
  const best = [...picked].sort((x, y) => y.kept - x.kept)[0]
  const name = l.private ? 'Your private league' : l.name
  const text = [
    `${name} is settled.`, podium,
    rug ? `Worst rug: ${rug.symbol}, ${rug.kept}% of its liquidity left.` : '',
    best ? `Best survivor: ${best.symbol}, ${best.kept}% kept.` : '',
    b.index ? `Ekor Index: ${b.index.score.toFixed(1)}.` : '',
    'Open Ekor to see your team and claim prizes after the dispute window.',
  ].filter(Boolean).join('\n')
  for (const c of chats) await tgSend(c.chat, text).catch(() => false)
}

// Badges for a settled weekly league: Winner, Podium (top three) and Beat the Index, each a 1-of-1 NFT, at most 20 per league.
async function awardBadges(l: LeagueRow) {
  if (l.private) return // only the public weekly leagues: a league of your own wallets must not farm oracle-paid NFTs
  const b = await board(l, l.end_ts)
  const valid = b.rows.filter((r) => !r.invalid)
  const earned: [string, BadgeKind][] = []
  valid.forEach((r, i) => {
    if (i === 0) earned.push([r.player, 'winner'])
    if (i < 3) earned.push([r.player, 'podium'])
    if (b.index && r.score > b.index.score) earned.push([r.player, 'index'])
  })
  const name = l.name
  for (const [player, kind] of earned.slice(0, 20)) {
    const row = await q.claimBadge(player, l.id, kind, name)
    if (row.mint) continue
    await q.setBadgeMint(row.id, await mintBadge(address(player), `Ekor ${BADGE[kind].title}`, `${API_ORIGIN}/badges/${row.id}.json`))
  }
}

async function settleDue() {
  const now = Date.now()
  for (const l of await q.leagues()) {
    // 10 minutes after the end, so an overlapping snapshot job has landed before the results are frozen.
    if (now < l.end_ts + 600_000 || (await q.result(l.id)) || !l.address) continue
    // One league's problem never blocks the others; a data gap waits for an admin decision.
    await settleOne(l).catch((e) => console.error(`league ${l.id} not settled: ${e.message}`))
  }
}

// The oracle's answer to a challenge. Upheld: results are rebuilt now (after any fix to the data) and posted.
app.post('/admin/leagues/:id/resolve', async (c) => {
  const l = await mustLeague(c.req.param('id'), null, true)
  const { upheld } = await c.req.json<{ upheld: boolean }>()
  let root = new Uint8Array(32), hash = new Uint8Array(32)
  if (upheld) {
    // The pot as first settled: the vault now also holds the challenger's bond, which goes back to them.
    const settled = await q.result(l.id)
    if (!settled) return c.json({ error: 'not settled yet' }, 409)
    const r = await results(l, BigInt(JSON.parse(settled.body).pot), l.end_ts, true)
    root = new Uint8Array(r.root)
    hash = new Uint8Array(r.hash)
    await q.replaceResult(l.id, { root: Buffer.from(r.root).toString('hex'), body: r.body, hash: r.hash.toString('hex'), tx: null })
  }
  return c.json({ tx: await chain.resolveChallenge(address(l.address!), !!upheld, root, hash) })
})

// Settles a league whose windows have gaps, after an admin has looked at them. The gaps are published with the results.
app.post('/admin/leagues/:id/settle', async (c) => {
  const l = await mustLeague(c.req.param('id'), null, true)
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
  // Scores rest on the snapshots, so this step gets a second chance.
  await step('snapshot', () => snapshot().catch(() => new Promise((r) => setTimeout(r, 5000)).then(snapshot)))
  await step('sync', async () => {
    // The public devnet RPC rate-limits: one league's 429 is retried and never stops the others.
    const failed: string[] = []
    for (const l of await q.leagues()) {
      // Entries are fixed once the draft closes (settlement syncs once more itself), so only drafting leagues are read.
      if (Date.now() > l.lock_ts + 30 * 60_000) continue
      await syncEntries(l).catch(() => new Promise((r) => setTimeout(r, 3000)).then(() => syncEntries(l))).catch((e) => failed.push(`${l.id}: ${String(e.message).slice(0, 60)}`))
    }
    if (failed.length) throw new Error(failed.join('; '))
  })
  await step('settle', settleDue)
  await step('challenges', expireDue)
  await step('push', pushAlerts)
  await step('rollover', rollover)
  return out
}
