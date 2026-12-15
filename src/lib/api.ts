// The Ekor server: CoinGecko data, scoring and sponsored transactions. The CoinGecko key lives
// only there, never in this app.
export const API = process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:8787'

export type Tier = 'mapan' | 'menengah' | 'fresh'
export type Card = {
  token: string; pool: string; symbol: string; name: string; image: string | null
  price: number; liq: number; vol24: number; fdv: number; ageDays: number; change24: number; tier: Tier; cost: number
}
export type League = {
  id: number; name: string; address: string; entryFee: string; lockTs: number; endTs: number; requireSgt: boolean
  status: 'open' | 'live' | 'ended' | 'settled'; entries: number
}
export type LeagueDetail = League & { pot: string; universe: Card[] }
export type TokenScore = { token: string; symbol: string; total: number; ret: number; kept: number }
export type Row = { entry: string; player: string; score: number; picks: string[]; captain: number; invalid: string | null; tokens: TokenScore[] }
// index: the Ekor Index benchmark team (never ranked); owned: % of teams that picked each token. Both appear once the draft closes.
export type Board = { status: League['status']; rows: Row[]; owned: Record<string, number>; index: { picks: string[]; captain: number; score: number; tokens: TokenScore[] } | null }
export type TokenInfo = {
  token: string; symbol: string | null; name: string | null; image: string | null; price: number | null; liq: number | null
  gtScore: number | null; mintAuthority: string | null; freezeAuthority: string | null; holders: number | null; top10Pct: number | null; description: string
  trades24: { buys: number; sells: number; buyers: number; sellers: number } | null; chart: number[]; card: Card | null
}
export type Results = { pot: string; winners: { entry: string; amount: string }[]; root: string }

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(API + path, { ...init, headers: { 'content-type': 'application/json', ...init?.headers } })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`)
  return body as T
}

export const api = {
  rules: () => req<{ picks: number; cap: number; minFresh: number; maxMapan: number }>('/rules'),
  leagues: () => req<League[]>('/leagues'),
  league: (id: number) => req<LeagueDetail>(`/leagues/${id}`),
  board: (id: number) => req<Board>(`/leagues/${id}/board`),
  results: (id: number) => req<Results>(`/leagues/${id}/results`),
  token: (addr: string) => req<TokenInfo>(`/token/${addr}`),
  sgt: (owner: string) => req<{ sgt: boolean; mint?: string }>(`/sgt/${owner}`),
  enterTx: (id: number, body: { player: string; picks: string[]; captain: number }) =>
    req<{ tx: string }>(`/leagues/${id}/enter-tx`, { method: 'POST', body: JSON.stringify(body) }),
  claimTx: (id: number, body: { entry: string; player: string }) =>
    req<{ tx: string; amount: string }>(`/leagues/${id}/claim-tx`, { method: 'POST', body: JSON.stringify(body) }),
  sync: (id: number) => req(`/leagues/${id}/sync`, { method: 'POST' }),
}

export const usd = (n: number) =>
  n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n.toFixed(2)}`
export const skr = (raw: string | bigint) => (Number(raw) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`

export function countdown(ts: number) {
  const m = Math.max(0, Math.round((ts - Date.now()) / 60_000))
  return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}
