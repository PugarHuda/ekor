// The Ekor server: CoinGecko data, scoring and sponsored transactions. The CoinGecko key lives
// only there, never in this app.
export const API = process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:8787'

export type Tier = 'mapan' | 'menengah' | 'fresh'
export type Card = {
  token: string; pool: string; symbol: string; name: string; image: string | null
  price: number; liq: number; vol24: number; fdv: number; ageDays: number; change24: number; tier: Tier; cost: number; form?: number[]
}
export type League = {
  id: number; name: string; address: string; entryFee: string; lockTs: number; endTs: number; requireSgt: boolean
  status: 'open' | 'live' | 'ended' | 'settled'; entries: number; format: Format; private: boolean
  seeker?: boolean; sponsor?: string | null
}
export type Format = 'top3' | 'winner' | 'fifty' | 'duel'
// Same rule as the server (score.ts): % of the pot per place.
export function splitFor(format: Format, entries: number): number[] {
  if (format === 'winner' || format === 'duel') return [100]
  if (format === 'fifty') {
    const k = Math.max(1, Math.floor(entries / 2))
    return Array(k).fill(Math.floor(100 / k))
  }
  return [60, 30, 10]
}
export const FORMAT: Record<Format, { label: string; pays: string }> = {
  top3: { label: 'Top three', pays: 'paid 60/30/10' },
  winner: { label: 'Winner takes all', pays: 'winner takes all' },
  fifty: { label: '50/50', pays: 'top half split it' },
  duel: { label: 'Head-to-head', pays: 'one on one, winner takes all' },
}
export type Played = League & { rank: number; of: number; score: number; vsIndex: number | null }
export type Profile = { player: string; played: Played[]; stats: { leagues: number; best: number | null; podiums: number; streak: number }; badges: string[]
  nfts: { kind: string; title: string; league: string; mint: string }[] }
// dispute: once settled, when results become final and whether someone has challenged them.
export type LeagueDetail = League & { pot: string; universe: Card[]; dispute: { until: number; challenge: { challenger: string; openedAt: number; resolved: boolean } | null } | null }
export type TokenScore = { token: string; symbol: string; total: number; ret: number; kept: number }
export type Row = {
  entry: string; player: string; score: number; picks: string[]; captain: number; invalid: string | null; tokens: TokenScore[]
  bench: (TokenScore & { in: boolean; for: string | null }) | null
  demo?: string | null // one of Ekor's own labelled demo wallets
}
// index: the Ekor Index benchmark team (never ranked); owned: % of teams that picked each token. Both appear once the draft closes.
export type Board = { status: League['status']; rows: Row[]; owned: Record<string, number>; index: { picks: string[]; captain: number; score: number; tokens: TokenScore[] } | null }
export type Radar = {
  league: number; name: string; since: number; phase: string
  tokens: { token: string; symbol: string; image: string | null; tier: Tier; cost: number; kept: number; change: number; liq: number }[]
  tiers: { tier: Tier; tokens: number; drained: number; rugged: number }[]
}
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

// Private leagues answer only with their invite key.
const key = (k?: string) => (k ? `?k=${encodeURIComponent(k)}` : '')

export const api = {
  rules: () => req<{ picks: number; cap: number; minFresh: number; maxMapan: number }>('/rules'),
  leagues: () => req<League[]>('/leagues'),
  league: (id: number, k?: string) => req<LeagueDetail>(`/leagues/${id}${key(k)}`),
  board: (id: number, k?: string) => req<Board>(`/leagues/${id}/board${key(k)}`),
  history: (id: number, entry: string, k?: string) => req<{ points: { ts: number; score: number; index: number | null }[] }>(`/leagues/${id}/history/${entry}${key(k)}`),
  results: (id: number, k?: string) => req<Results>(`/leagues/${id}/results${key(k)}`),
  token: (addr: string) => req<TokenInfo>(`/token/${addr}`),
  radar: (id: number | 'latest' = 'latest') => req<Radar>(`/radar/${id}`),
  survivors: () => req<{ token: string; symbol: string; image: string | null; tier: Tier; leagues: number; survived: number; kept: number }[]>('/survivors'),
  player: (addr: string) => req<Profile>(`/players/${addr}`),
  telegramLink: (body: { player: string; ts: number; signed: string }) => req<{ url: string }>('/telegram/link', { method: 'POST', body: JSON.stringify(body) }),
  pro: (player: string) => req<{ active: boolean; until: number; price: string; days: number; perks: string[] }>(`/pro/${player}`),
  proTx: (player: string) => req<{ tx: string }>('/pro/tx', { method: 'POST', body: JSON.stringify({ player }) }),
  proConfirm: (player: string, sig: string) => req<{ active: boolean; until: number }>('/pro/confirm', { method: 'POST', body: JSON.stringify({ player, sig }) }),
  faucet: (body: { player: string; ts: number; signed: string }) => req<{ ok: boolean; amount: string }>('/faucet', { method: 'POST', body: JSON.stringify(body) }),
  createLeague: (body: { creator: string; name: string; format: Format; startsInMin: number; days: number; entryFee: string; ts: number; signed: string }) =>
    req<League & { invite: string }>('/leagues', { method: 'POST', body: JSON.stringify(body) }),
  sgt: (owner: string) => req<{ sgt: boolean; mint?: string }>(`/sgt/${owner}`),
  enterTx: (id: number, body: { player: string; picks: string[]; captain: number; bench?: string }, k?: string) =>
    req<{ tx: string }>(`/leagues/${id}/enter-tx${key(k)}`, { method: 'POST', body: JSON.stringify(body) }),
  claimTx: (id: number, body: { entry: string; player: string }, k?: string) =>
    req<{ tx: string; amount: string }>(`/leagues/${id}/claim-tx${key(k)}`, { method: 'POST', body: JSON.stringify(body) }),
  challengeTx: (id: number, body: { player: string; reason: string }, k?: string) =>
    req<{ tx: string }>(`/leagues/${id}/challenge-tx${key(k)}`, { method: 'POST', body: JSON.stringify(body) }),
  chat: (id: number, k?: string) => req<{ player: string; text: string; ts: number }[]>(`/leagues/${id}/chat${key(k)}`),
  say: (id: number, body: { player: string; text: string; ts: number; signed: string }, k?: string) =>
    req(`/leagues/${id}/chat${key(k)}`, { method: 'POST', body: JSON.stringify(body) }),
  registerPush: (body: { player: string; token: string; ts: number; signed: string }) => req<{ ok: boolean; push: boolean }>('/push/register', { method: 'POST', body: JSON.stringify(body) }),
  swapTx: (id: number, body: { player: string; index: number; token: string }, k?: string) =>
    req<{ tx: string }>(`/leagues/${id}/swap-tx${key(k)}`, { method: 'POST', body: JSON.stringify(body) }),
  sync: (id: number, k?: string) => req(`/leagues/${id}/sync${key(k)}`, { method: 'POST' }),
}

export const usd = (n: number) =>
  n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n.toFixed(2)}`
export const skr = (raw: string | bigint) => (Number(raw) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`

export function countdown(ts: number) {
  const m = Math.max(0, Math.round((ts - Date.now()) / 60_000))
  return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

// Wallet-signed requests: the same text the server checks (actionMessage in server/src/app.ts).
export const actionMessage = (action: 'create' | 'faucet', player: string, ts: number) => new TextEncoder().encode(`Ekor ${action}\nplayer:${player}\nts:${ts}`)
