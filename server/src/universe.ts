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

export const RULES = { picks: 5, cap: 90, minFresh: 1, maxMapan: 2 }

export type Card = { token: string; symbol: string; name: string; image: string | null; tier: Tier; cost: number; price: number; liq: number; vol24: number; fdv: number; ageDays: number; pool: string; change24: number }

export function tierOf(r: { fdv: number; mcap: number; poolCreated: number }, now = Date.now()): Tier {
  if (now - r.poolCreated < 7 * DAY) return 'fresh'
  return Math.max(r.fdv, r.mcap) >= 50e6 ? 'mapan' : 'menengah'
}

// Deeper liquidity costs more salary, so a cheap fresh token is the risky bargain.
export const costOf = (liq: number) => Math.min(30, Math.max(8, Math.round(10 + 5 * Math.log10(Math.max(liq, 1) / 30_000))))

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
      token: r.token, symbol: r.symbol, name: r.name, image: r.image, tier: tierOf(r, now), cost: costOf(r.liq),
      price: r.price, liq: Math.round(r.liq), vol24: Math.round(r.vol24), fdv: Math.round(r.fdv), ageDays: Math.floor((now - r.poolCreated) / DAY), pool: r.pool, change24: r.change24,
    }))
}

// Returns the reason a lineup is invalid, or null. The app enforces the same rules;
// the server re-checks because picks are just bytes onchain.
export function checkLineup(picks: string[], captain: number, universe: Card[]): string | null {
  const byToken = new Map(universe.map((c) => [c.token, c]))
  if (picks.length !== RULES.picks) return `pilih tepat ${RULES.picks} token`
  if (new Set(picks).size !== picks.length) return 'token tidak boleh dobel'
  if (!(captain >= 0 && captain < picks.length)) return 'kapten tidak valid'
  const cards = picks.map((p) => byToken.get(p))
  if (cards.some((c) => !c)) return 'ada token di luar daftar draft'
  const cs = cards as Card[]
  if (cs.reduce((a, c) => a + c.cost, 0) > RULES.cap) return `melebihi salary cap ${RULES.cap}`
  if (cs.filter((c) => c.tier === 'fresh').length < RULES.minFresh) return 'minimal 1 token fresh'
  if (cs.filter((c) => c.tier === 'mapan').length > RULES.maxMapan) return 'maksimal 2 token mapan'
  return null
}
