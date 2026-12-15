// Thin CoinGecko client. The key lives only here, on the server: the app never sees it.
// CG_PRO_KEY (Analyst/Pro) or CG_DEMO_KEY (free Demo plan); Pro unlocks megafilter.
const PRO = process.env.CG_PRO_KEY
const DEMO = process.env.CG_DEMO_KEY
const BASE = PRO ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3'
const HEADERS: Record<string, string> = { accept: 'application/json', ...(PRO ? { 'x-cg-pro-api-key': PRO } : DEMO ? { 'x-cg-demo-api-key': DEMO } : {}) }
export const plan = PRO ? 'pro' : DEMO ? 'demo' : 'keyless'

const cache = new Map<string, { at: number; data: unknown }>()

// ponytail: in-memory TTL cache, one process. Move to Redis if we ever run several servers.
export async function cg<T = any>(path: string, ttlMs = 60_000): Promise<T> {
  const hit = cache.get(path)
  if (hit && Date.now() - hit.at < ttlMs) return hit.data as T
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(BASE + path, { headers: HEADERS })
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt))
      continue
    }
    if (!res.ok) throw new Error(`CoinGecko ${res.status} on ${path}: ${(await res.text()).slice(0, 200)}`)
    const data = await res.json()
    if (cache.size > 2000) cache.delete(cache.keys().next().value!) // oldest first: Map keeps insertion order
    cache.set(path, { at: Date.now(), data })
    return data as T
  }
}

const num = (x: unknown) => (x == null ? 0 : Number(x)) || 0
const addr = (id: string) => id.replace(/^solana_/, '')

export type PoolRow = {
  token: string; symbol: string; name: string; image: string | null
  price: number; liq: number; vol24: number; fdv: number; mcap: number
  poolCreated: number; pool: string; change24: number
}

// Pools from GeckoTerminal-backed onchain endpoints, flattened to their base token.
export async function solanaPools(): Promise<PoolRow[]> {
  const paths = [
    ...[1, 2, 3].map((p) => `/onchain/networks/solana/trending_pools?include=base_token&page=${p}&duration=24h`),
    ...[1, 2].map((p) => `/onchain/networks/solana/new_pools?include=base_token&page=${p}`),
    ...(plan === 'keyless' ? [] : [1, 2, 3].map((p) => `/onchain/networks/solana/pools?include=base_token&page=${p}&sort=h24_volume_usd_desc`)),
  ]
  const rows: PoolRow[] = []
  for (const p of paths) {
    const res = await cg<any>(p, 10 * 60_000).catch(() => null)
    if (!res) continue
    const toks = new Map<string, any>((res.included ?? []).map((t: any) => [t.id, t.attributes]))
    for (const d of res.data ?? []) {
      const a = d.attributes
      const tid = d.relationships?.base_token?.data?.id
      const t = toks.get(tid) ?? {}
      rows.push({
        token: addr(tid ?? ''), symbol: t.symbol ?? a.name?.split(' / ')[0] ?? '?', name: t.name ?? '', image: t.image_url && t.image_url !== 'missing.png' ? t.image_url : null,
        price: num(a.base_token_price_usd), liq: num(a.reserve_in_usd), vol24: num(a.volume_usd?.h24), fdv: num(a.fdv_usd), mcap: num(a.market_cap_usd),
        poolCreated: Date.parse(a.pool_created_at) || 0, pool: a.address, change24: num(a.price_change_percentage?.h24),
      })
    }
  }
  return rows
}

// Batch price + total liquidity across all of a token's pools: the scoring snapshot.
export async function tokensMulti(tokens: string[]) {
  const out = new Map<string, { price: number; liq: number }>()
  for (let i = 0; i < tokens.length; i += 30) {
    const res = await cg<any>(`/onchain/networks/solana/tokens/multi/${tokens.slice(i, i + 30).join(',')}`, 60_000)
    for (const d of res.data ?? []) out.set(d.attributes.address, { price: num(d.attributes.price_usd), liq: num(d.attributes.total_reserve_in_usd) })
  }
  return out
}

// Card details for the draft screen: security flags and holder concentration.
export async function tokenCard(token: string) {
  const [info, holders, pools] = await Promise.all([
    cg<any>(`/onchain/networks/solana/tokens/${token}/info`, 30 * 60_000).catch((e: Error) => (/CoinGecko 404 /.test(e.message) ? 'missing' : null)),
    cg<any>(`/onchain/networks/solana/tokens/${token}/top_holders?holders=10`, 30 * 60_000).catch(() => null),
    cg<any>(`/onchain/networks/solana/tokens/${token}/pools?page=1`, 10 * 60_000).catch(() => null),
  ])
  const missing = info === 'missing' // a confirmed 404, not an outage
  const a = (info !== 'missing' && info?.data?.attributes) || {}
  const top = holders?.data?.attributes?.holders ?? []
  const p0 = pools?.data?.[0]?.attributes
  const tx = p0?.transactions?.h24
  return {
    token,
    missing,
    symbol: a.symbol ?? null,
    name: a.name ?? null,
    image: a.image_url && a.image_url !== 'missing.png' ? a.image_url : null,
    topPool: p0?.address ?? null,
    price: p0 ? num(p0.base_token_price_usd) : null,
    liq: p0 ? num(p0.reserve_in_usd) : null,
    trades24: tx ? { buys: num(tx.buys), sells: num(tx.sells), buyers: num(tx.buyers), sellers: num(tx.sellers) } : null,
    gtScore: a.gt_score ?? null,
    mintAuthority: a.mint_authority ?? null,
    freezeAuthority: a.freeze_authority ?? null,
    holders: a.holders?.count ?? null,
    top10Pct: top.length ? Math.round(top.reduce((s: number, h: any) => s + num(h.percentage), 0) * 10) / 10 : null,
    description: (a.description ?? '').slice(0, 280),
    websites: a.websites ?? [],
    pools: (pools?.data ?? []).slice(0, 3).map((p: any) => ({ name: p.attributes.name, dex: p.relationships?.dex?.data?.id, liq: num(p.attributes.reserve_in_usd) })),
  }
}

// Daily closes of a pool, turned into daily % changes, oldest first.
export async function poolForm(pool: string, days = 7): Promise<number[]> {
  const res = await cg<any>(`/onchain/networks/solana/pools/${pool}/ohlcv/day?limit=${days + 1}`, 6 * 3_600_000).catch(() => null)
  const closes = ((res?.data?.attributes?.ohlcv_list ?? []) as number[][]).map((r) => r[4]).reverse()
  return closes.slice(1).map((c, i) => Math.round((c / closes[i] - 1) * 1000) / 10)
}

export async function poolOhlcv(pool: string, days = 7) {
  const res = await cg<any>(`/onchain/networks/solana/pools/${pool}/ohlcv/hour?aggregate=4&limit=${days * 6}`, 30 * 60_000).catch(() => null)
  return (res?.data?.attributes?.ohlcv_list ?? []).map((r: number[]) => r[4]).reverse() as number[]
}
