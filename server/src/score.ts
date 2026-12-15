// Tail League scoring. Pure functions: the same inputs always give the same points,
// so anyone can re-run the published snapshots and check the onchain merkle root.

export type Tier = 'mapan' | 'menengah' | 'fresh'
export const TIER_MULT: Record<Tier, number> = { mapan: 1, menengah: 1.2, fresh: 1.5 }
export type Obs = { price: number; liq: number }
export type Pick = { start: Obs; end: Obs; tier: Tier }

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const round1 = (x: number) => Math.round(x * 10) / 10

// One token over the league window. Price gains are capped so a pump can't win alone;
// keeping liquidity earns points and a rug (liquidity down >80%) costs a lot.
export function tokenScore(start: Obs, end: Obs, tier: Tier) {
  const r = start.price > 0 ? (end.price / start.price - 1) * 100 : -100
  const ratio = start.liq > 0 ? end.liq / start.liq : 0
  const ret = clamp(r, -100, 200) * 0.5
  const survival = ratio >= 0.5 ? 30 : 0
  const retention = clamp(ratio, 0, 1) * 40
  const rug = ratio < 0.2 ? -60 : 0
  const base = ret + survival + retention + rug
  return { ret: round1(ret), kept: Math.round(clamp(ratio, 0, 9.99) * 100), survival, retention: round1(retention), rug, base: round1(base), total: round1(base * TIER_MULT[tier]) }
}

// bench: an optional sixth token. It steps in for the first pick that got rugged (under 20% of its liquidity
// left); the captain bonus doesn't move with it. `sub` says which pick it replaced.
export function teamScore(picks: Pick[], captain: number, bench?: Pick) {
  const tokens = picks.map((p, i) => {
    const s = tokenScore(p.start, p.end, p.tier)
    return { ...s, total: i === captain ? round1(s.total * 2) : s.total }
  })
  const out = bench ? tokens.findIndex((t) => t.rug < 0) : -1
  const benchScore = bench ? tokenScore(bench.start, bench.end, bench.tier) : null
  const counted = tokens.map((t, i) => (i === out && benchScore ? benchScore.total : t.total))
  return { tokens, bench: benchScore, sub: out, total: round1(counted.reduce((a, t) => a + t, 0)) }
}

// Robust "price at a moment": median over a window of snapshots, so a single
// manipulated print can't move the score.
export function median(obs: Obs[]): Obs {
  if (!obs.length) return { price: 0, liq: 0 }
  const mid = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b)
    const m = s.length >> 1
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
  }
  return { price: mid(obs.map((o) => o.price)), liq: mid(obs.map((o) => o.liq)) }
}

export const SPLIT = [60, 30, 10] // % of pot for places 1..3

// Contest formats, as % of the pot per place. Head-to-head is a two-entry league paid like winner-takes-all;
// 50/50 pays the top half equally (rounding dust stays in the vault).
export function splitFor(format: string | undefined, entries: number): number[] {
  if (format === 'winner' || format === 'duel') return [100]
  if (format === 'fifty') {
    const k = Math.max(1, Math.floor(entries / 2))
    return Array(k).fill(Math.floor(100 / k))
  }
  return SPLIT
}

// Tied entries share the places they occupy. Integer base units; any rounding dust stays in the vault.
export function payouts(scores: { entry: string; score: number }[], pot: bigint, split = SPLIT) {
  const ranked = [...scores].sort((a, b) => b.score - a.score || a.entry.localeCompare(b.entry))
  const out = new Map<string, bigint>()
  for (let i = 0; i < ranked.length && i < split.length; ) {
    let j = i
    while (j + 1 < ranked.length && ranked[j + 1].score === ranked[i].score) j++
    const pct = split.slice(i, j + 1).reduce((a, b) => a + b, 0)
    const each = (pot * BigInt(pct)) / 100n / BigInt(j - i + 1)
    for (let k = i; k <= j; k++) if (each > 0n) out.set(ranked[k].entry, each)
    i = j + 1
  }
  return out
}
