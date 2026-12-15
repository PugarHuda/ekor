import type { PoolRow } from './coingecko.ts'
import type { Tier } from './score.ts'

// Quote assets and majors are not "long tail": they never enter the draft.
const EXCLUDE = new Set([
  'So11111111111111111111111111111111111111112', // wSOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  'USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB', // USD1
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
])
const DAY = 86_400_000

export const RULES = { picks: 5, cap: 90, minFresh: 1, maxMapan: 2, benchMaxCost: 12 }

// form: daily price change in % for the last days before the league opened, oldest first (racecard form figures).
export type Card = { token: string; symbol: string; name: string; image: string | null; tier: Tier; cost: number; price: number; liq: number; vol24: number; fdv: number; ageDays: number; pool: string; change24: number; form?: number[] }

export function tierOf(r: { fdv: number; mcap: number; poolCreated: number }, now = Date.now()): Tier {
  if (now - r.poolCreated < 7 * DAY) return 'fresh'
  return Math.max(r.fdv, r.mcap) >= 50e6 ? 'mapan' : 'menengah'
}

// Deeper liquidity costs more salary, so a cheap fresh token is the risky bargain.
// Salary: deeper liquidity costs more, and so does trading heat (24h volume against liquidity),
// from -2 for a sleepy pool to +3 for one turning over 8x its depth in a day.
export const costOf = (liq: number, vol24 = liq) => {
  const heat = vol24 > 0 && liq > 0 ? Math.min(3, Math.max(-2, Math.round(Math.log2(vol24 / liq)))) : 0
  return Math.min(30, Math.max(8, Math.round(10 + 5 * Math.log10(Math.max(liq, 1) / 30_000)) + heat))
}

export function buildUniverse(rows: PoolRow[], now = Date.now(), size = 60): Card[] {
  const best = new Map<string, PoolRow>()
  for (const r of rows) {
    if (!r.token || EXCLUDE.has(r.token)) continue
    const prev = best.get(r.token)
    if (!prev || r.liq > prev.liq) best.set(r.token, r) // a token's deepest pool represents it
  }
  // Copycats share a ticker: keep only the deepest token per symbol so a draft card is unambiguous.
  const bySymbol = new Map<string, PoolRow>()
  for (const r of best.values()) {
    const k = r.symbol.toUpperCase()
    if (!bySymbol.has(k) || r.liq > bySymbol.get(k)!.liq) bySymbol.set(k, r)
  }
  return [...bySymbol.values()]
    .filter((r) => r.liq >= 30_000 && r.vol24 >= 5_000 && Math.max(r.fdv, r.mcap) < 1e9 && r.price > 0)
    .sort((a, b) => b.vol24 - a.vol24)
    .slice(0, size)
    .map((r) => ({
      token: r.token, symbol: r.symbol, name: r.name, image: r.image, tier: tierOf(r, now), cost: costOf(r.liq, r.vol24),
      price: r.price, liq: Math.round(r.liq), vol24: Math.round(r.vol24), fdv: Math.round(r.fdv), ageDays: Math.floor((now - r.poolCreated) / DAY), pool: r.pool, change24: r.change24,
    }))
}

// The bench pick: a cheap token outside the team. Returns why it can't count, or null.
export function checkBench(bench: string, picks: string[], universe: Card[]): string | null {
  const c = universe.find((u) => u.token === bench)
  if (!c) return 'bench token not in the draft pool'
  if (picks.includes(bench)) return 'bench token is already in the team'
  if (c.cost > RULES.benchMaxCost) return `bench pick must cost ${RULES.benchMaxCost} or less`
  return null
}

// Returns the reason a lineup is invalid, or null. The app enforces the same rules;
// the server re-checks because picks are just bytes onchain.
export function checkLineup(picks: string[], captain: number, universe: Card[]): string | null {
  if (!Array.isArray(picks)) return `pick exactly ${RULES.picks} tokens`
  const byToken = new Map(universe.map((c) => [c.token, c]))
  if (picks.length !== RULES.picks) return `pick exactly ${RULES.picks} tokens`
  if (new Set(picks).size !== picks.length) return 'duplicate token'
  if (!(captain >= 0 && captain < picks.length)) return 'invalid captain'
  const cards = picks.map((p) => byToken.get(p))
  if (cards.some((c) => !c)) return 'token not in the draft pool'
  const cs = cards as Card[]
  if (cs.reduce((a, c) => a + c.cost, 0) > RULES.cap) return `over the ${RULES.cap} salary cap`
  if (cs.filter((c) => c.tier === 'fresh').length < RULES.minFresh) return 'at least 1 Fresh token'
  if (cs.filter((c) => c.tier === 'mapan').length > RULES.maxMapan) return 'at most 2 Established tokens'
  return null
}

// The Ekor Index: a benchmark team, not an entry. The most liquid lineup the rules allow, captained by
// its deepest pick. It is never ranked or paid; players see whether they beat it.
export const indexTeam = (universe: Card[]) => searchTeam(universe, [...universe].sort((a, b) => b.liq - a.liq))

// Quick pick for a Blink: a random legal lineup (shuffled order, same search).
export function randomTeam(universe: Card[], rnd = Math.random) {
  const order = [...universe]
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return searchTeam(universe, order)
}

// Depth-first over `order`: the first complete legal lineup found.
export function searchTeam(universe: Card[], byLiq: Card[]): { picks: string[]; captain: number } | null {
  if (!universe.some((c) => c.tier === 'fresh')) return null
  const minCost = Math.min(...universe.map((c) => c.cost))
  const team: Card[] = []
  // Depth-first in liquidity order: the first complete lineup found is the most liquid one the rules allow.
  const go = (from: number): boolean => {
    if (team.length === RULES.picks) return checkLineup(team.map((c) => c.token), 0, universe) === null
    for (let i = from; i < byLiq.length; i++) {
      const c = byLiq[i]
      const left = RULES.picks - team.length - 1
      if (team.reduce((a, x) => a + x.cost, 0) + c.cost + left * minCost > RULES.cap) continue
      if (c.tier === 'mapan' && team.filter((x) => x.tier === 'mapan').length >= RULES.maxMapan) continue
      if (left === 0 && c.tier !== 'fresh' && !team.some((x) => x.tier === 'fresh')) continue
      team.push(c)
      if (go(i + 1)) return true
      team.pop()
    }
    return false
  }
  return go(0) ? { picks: team.map((c) => c.token), captain: 0 } : null
}
