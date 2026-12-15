import { createHash } from 'node:crypto'
import { q, type LeagueRow } from './db.ts'
import { median, payouts, splitFor, teamScore, type Obs } from './score.ts'
import { checkBench, checkLineup, indexTeam, type Card } from './universe.ts'
import { build, leaf } from './merkle.ts'
import { getAddressEncoder, type Address } from '@solana/kit'

const H = 3_600_000
export const START_WINDOW = 2 * H // start price = median of the first 2h after lock
export const END_WINDOW = 6 * H // final price = median of the last 6h

export async function board(l: LeagueRow, now = Date.now()) {
  const universe: Card[] = JSON.parse(l.universe)
  const cards = new Map(universe.map((c) => [c.token, c]))
  const entries = await q.entries(l.id)
  const idx = indexTeam(universe)
  const tokens = [...new Set([...entries.flatMap((e) => [...(JSON.parse(e.picks) as string[]), ...(e.bench ? [e.bench] : [])]), ...(idx?.picks ?? [])])].filter((t) => cards.has(t))
  const snaps = now < l.lock_ts ? [] : await q.snapsOf(tokens, l.lock_ts, Math.min(now, l.end_ts))
  const within = (t: string, from: number, to: number) => snaps.filter((s) => s.token === t && s.ts >= from && s.ts <= to)
  // Live board only: an empty window (first minutes after lock, a missed tick) falls back to the nearest snapshot
  // instead of reading as zero liquidity. Final results use the strict windows; results() refuses to pay on gaps.
  const live = (t: string, from: number, to: number, edge: 'first' | 'last') => {
    const w = within(t, from, to)
    const all = snaps.filter((s) => s.token === t)
    return median(w.length ? w : all.length ? [edge === 'first' ? all[0] : all[all.length - 1]] : [])
  }
  const obs = new Map<string, { start: Obs; end: Obs }>()
  const get = (t: string) => {
    if (!obs.has(t))
      obs.set(t, now >= l.end_ts
        ? { start: median(within(t, l.lock_ts, l.lock_ts + START_WINDOW)), end: median(within(t, l.end_ts - END_WINDOW, l.end_ts)) }
        : { start: live(t, l.lock_ts, l.lock_ts + START_WINDOW, 'first'), end: live(t, now - H, now, 'last') })
    return obs.get(t)!
  }
  const rows = entries.map((e) => {
    const picks: string[] = JSON.parse(e.picks)
    const invalid = checkLineup(picks, e.captain, universe)
    if (invalid || now < l.lock_ts) return { entry: e.entry, player: e.player, picks, captain: e.captain, invalid, score: 0, tokens: [] as any[], bench: null }
    const bench = e.bench && !checkBench(e.bench, picks, universe) ? e.bench : null
    const s = teamScore(picks.map((p) => ({ ...get(p), tier: cards.get(p)!.tier })), e.captain, bench ? { ...get(bench), tier: cards.get(bench)!.tier } : undefined)
    return {
      entry: e.entry, player: e.player, picks, captain: e.captain, invalid: null, score: s.total,
      tokens: s.tokens.map((t, i) => ({ token: picks[i], symbol: cards.get(picks[i])!.symbol, ...t })),
      bench: bench && s.bench ? { token: bench, symbol: cards.get(bench)!.symbol, ...s.bench, in: s.sub >= 0, for: s.sub >= 0 ? picks[s.sub] : null } : null,
    }
  })
  rows.sort((a, b) => b.score - a.score)
  if (now < l.lock_ts) return { rows, prices: {}, owned: {}, index: null }
  // How many teams picked each token: shown only after the draft closes, so nobody copies.
  const valid = rows.filter((r) => !r.invalid)
  const owned: Record<string, number> = {}
  for (const r of valid) for (const p of r.picks) owned[p] = (owned[p] ?? 0) + 1
  for (const t in owned) owned[t] = Math.round((owned[t] / valid.length) * 100)
  const index = idx ? { ...idx, ...teamScore(idx.picks.map((p) => ({ ...get(p), tier: cards.get(p)!.tier })), idx.captain) } : null
  return {
    rows, owned, prices: Object.fromEntries(obs),
    index: index && { picks: index.picks, captain: index.captain, score: index.total, tokens: index.tokens.map((t, i) => ({ token: index.picks[i], symbol: cards.get(index.picks[i])!.symbol, ...t })) },
  }
}

const enc = getAddressEncoder()

// Final results: everything needed to re-check the payout, hashed, plus the merkle tree the program verifies.
// Fails closed: a picked token with an empty start or end window (an oracle outage) blocks settlement, because
// it would read as price 0 and score like a rug. Only an admin can settle anyway (allowGaps), and the gaps are
// written into the published results. Verifying an already settled result passes allowGaps to rebuild it as posted.
export async function results(l: LeagueRow, pot: bigint, now = Date.now(), allowGaps = false) {
  const b = await board(l, now)
  const picked = new Set(b.rows.filter((r) => !r.invalid).flatMap((r) => (r.bench?.in ? [...r.picks, r.bench.token] : r.picks))) // the Index alone never blocks a payout
  const gaps = Object.entries(b.prices).filter(([t, o]) => picked.has(t) && (!o.start.price || !o.end.price)).map(([t]) => t)
  if (!allowGaps && gaps.length) throw new Error(`no snapshots in the start or end window for ${gaps.length} token(s); not settling yet`)
  const valid = b.rows.filter((r) => !r.invalid)
  const pay = payouts(valid.map((r) => ({ entry: r.entry, score: r.score })), pot, splitFor(l.format, valid.length))
  const winners = [...pay].map(([entry, amount]) => ({ entry, amount }))
  const tree = build(winners.map((w) => leaf(new Uint8Array(enc.encode(w.entry as Address)), w.amount)))
  const body = JSON.stringify({
    league: l.id, address: l.address, pot: pot.toString(), lock_ts: l.lock_ts, end_ts: l.end_ts, start_window: START_WINDOW, end_window: END_WINDOW,
    prices: b.prices, board: b.rows.map((r) => ({ entry: r.entry, player: r.player, picks: r.picks, captain: r.captain, bench: r.bench?.token ?? null, benchIn: r.bench?.in ?? false, invalid: r.invalid, score: r.score })),
    gaps, winners: winners.map((w) => ({ entry: w.entry, amount: w.amount.toString() })),
    root: Buffer.from(tree.root).toString('hex'),
  })
  const hash = createHash('sha256').update(body).digest()
  return { body, hash, root: tree.root, winners, proof: (entry: string) => tree.proof(winners.findIndex((w) => w.entry === entry)) }
}

// Rug Radar: every draft-pool token, ranked by how much of its liquidity has left since the draft closed
// (or since the league opened, while the draft is still on). Useful whether or not you play.
export async function radar(l: LeagueRow, now = Date.now()) {
  const universe: Card[] = JSON.parse(l.universe)
  const from = now >= l.lock_ts ? l.lock_ts : l.created_at
  const tokens = universe.map((c) => c.token)
  const [first, last] = await Promise.all([q.snapsOf(tokens, from, from + START_WINDOW), q.snapsOf(tokens, now - 2 * H, now)])
  const of = (rows: typeof first, t: string) => rows.filter((s) => s.token === t)
  const rows = universe
    .map((c) => {
      const a = of(first, c.token), b = of(last, c.token)
      if (!a.length || !b.length) return null
      const start = median(a), end = median(b)
      return {
        token: c.token, symbol: c.symbol, image: c.image, tier: c.tier, cost: c.cost,
        kept: start.liq > 0 ? Math.round((end.liq / start.liq) * 100) : 0,
        change: start.price > 0 ? Math.round((end.price / start.price - 1) * 1000) / 10 : 0,
        liq: Math.round(end.liq),
      }
    })
    .filter((r) => r !== null)
    .sort((x, y) => x.kept - y.kept)
  // What the week has taught so far: how often each tier drained, so players learn what a rug looks like.
  const tiers = (['fresh', 'menengah', 'mapan'] as const).map((tier) => {
    const t = rows.filter((r) => r.tier === tier)
    return { tier, tokens: t.length, drained: t.filter((r) => r.kept < 50).length, rugged: t.filter((r) => r.kept < 20).length }
  })
  return { league: l.id, name: l.name, since: from, phase: now >= l.lock_ts ? 'since the draft closed' : 'since the league opened', tokens: rows, tiers }
}

// A team's score through the week, every 3 hours since the draft closed, next to the Ekor Index:
// the same scoring as the board, with the end price taken from the hour before each point.
export async function history(l: LeagueRow, entry: string, now = Date.now()) {
  if (now < l.lock_ts) return { points: [] as { ts: number; score: number; index: number | null }[] }
  const universe: Card[] = JSON.parse(l.universe)
  const cards = new Map(universe.map((c) => [c.token, c]))
  const e = (await q.entries(l.id)).find((x) => x.entry === entry)
  if (!e) return { points: [] }
  const picks: string[] = JSON.parse(e.picks)
  const idx = indexTeam(universe)
  const tokens = [...new Set([...picks, ...(e.bench ? [e.bench] : []), ...(idx?.picks ?? [])])].filter((t) => cards.has(t))
  const to = Math.min(now, l.end_ts)
  const snaps = await q.snapsOf(tokens, l.lock_ts, to)
  const of = (t: string, from: number, until: number) => snaps.filter((s) => s.token === t && s.ts >= from && s.ts <= until)
  const startOf = new Map(tokens.map((t) => [t, median(of(t, l.lock_ts, l.lock_ts + START_WINDOW).length ? of(t, l.lock_ts, l.lock_ts + START_WINDOW) : of(t, l.lock_ts, to).slice(0, 1))]))
  const at = (t: string, ts: number) => ({ start: startOf.get(t)!, end: median(of(t, ts - H, ts).length ? of(t, ts - H, ts) : of(t, l.lock_ts, ts).slice(-1)), tier: cards.get(t)!.tier })
  const points = []
  for (let ts = l.lock_ts + 3 * H; ts <= to; ts += 3 * H) {
    const team = teamScore(picks.map((p) => at(p, ts)), e.captain, e.bench && cards.has(e.bench) ? at(e.bench, ts) : undefined)
    points.push({ ts, score: team.total, index: idx ? teamScore(idx.picks.map((p) => at(p, ts)), idx.captain).total : null })
  }
  return { points }
}
