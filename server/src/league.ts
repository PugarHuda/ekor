import { createHash } from 'node:crypto'
import { q, type LeagueRow } from './db.ts'
import { median, payouts, teamScore, type Obs } from './score.ts'
import { checkLineup, type Card } from './universe.ts'
import { build, leaf } from './merkle.ts'
import { getAddressEncoder, type Address } from '@solana/kit'

const H = 3_600_000
export const START_WINDOW = 2 * H // start price = median of the first 2h after lock
export const END_WINDOW = 6 * H // final price = median of the last 6h

export async function board(l: LeagueRow, now = Date.now()) {
  const universe: Card[] = JSON.parse(l.universe)
  const cards = new Map(universe.map((c) => [c.token, c]))
  const entries = await q.entries(l.id)
  const tokens = [...new Set(entries.flatMap((e) => JSON.parse(e.picks) as string[]))].filter((t) => cards.has(t))
  const snaps = now < l.lock_ts ? [] : await q.snapsOf(tokens, l.lock_ts, Math.min(now, l.end_ts))
  const between = (t: string, from: number, to: number) => median(snaps.filter((s) => s.token === t && s.ts >= from && s.ts <= to))
  const obs = new Map<string, { start: Obs; end: Obs }>()
  const get = (t: string) => {
    if (!obs.has(t))
      obs.set(t, {
        start: between(t, l.lock_ts, l.lock_ts + START_WINDOW),
        end: now >= l.end_ts ? between(t, l.end_ts - END_WINDOW, l.end_ts) : between(t, now - H, now),
      })
    return obs.get(t)!
  }
  const rows = entries.map((e) => {
    const picks: string[] = JSON.parse(e.picks)
    const invalid = checkLineup(picks, e.captain, universe)
    if (invalid || now < l.lock_ts) return { entry: e.entry, player: e.player, picks, captain: e.captain, invalid, score: 0, tokens: [] as any[] }
    const s = teamScore(picks.map((p) => ({ ...get(p), tier: cards.get(p)!.tier })), e.captain)
    return { entry: e.entry, player: e.player, picks, captain: e.captain, invalid: null, score: s.total, tokens: s.tokens.map((t, i) => ({ token: picks[i], symbol: cards.get(picks[i])!.symbol, ...t })) }
  })
  rows.sort((a, b) => b.score - a.score)
  return { rows, prices: Object.fromEntries(obs) }
}

const enc = getAddressEncoder()

// Final results: everything needed to re-check the payout, hashed, plus the merkle tree the program verifies.
export async function results(l: LeagueRow, pot: bigint, now = Date.now()) {
  const b = await board(l, now)
  const pay = payouts(b.rows.filter((r) => !r.invalid).map((r) => ({ entry: r.entry, score: r.score })), pot)
  const winners = [...pay].map(([entry, amount]) => ({ entry, amount }))
  const tree = build(winners.map((w) => leaf(new Uint8Array(enc.encode(w.entry as Address)), w.amount)))
  const body = JSON.stringify({
    league: l.id, address: l.address, pot: pot.toString(), lock_ts: l.lock_ts, end_ts: l.end_ts, start_window: START_WINDOW, end_window: END_WINDOW,
    prices: b.prices, board: b.rows.map((r) => ({ entry: r.entry, player: r.player, picks: r.picks, captain: r.captain, invalid: r.invalid, score: r.score })),
    winners: winners.map((w) => ({ entry: w.entry, amount: w.amount.toString() })),
    root: Buffer.from(tree.root).toString('hex'),
  })
  const hash = createHash('sha256').update(body).digest()
  return { body, hash, root: tree.root, winners, proof: (entry: string) => tree.proof(winners.findIndex((w) => w.entry === entry)) }
}
