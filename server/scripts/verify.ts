// Independent verifier (runs in GitHub Actions with its own key, not on the Ekor server).
// For every settled league of the oracle it reads the entries and bench picks straight from chain, takes the
// public snapshots from the API, recomputes every score and the payout merkle root with the open scoring code,
// and attests onchain only if its root equals the one the oracle posted. Mismatches are reported, never attested.
// What it doesn't take from the oracle: picks, captains and bench picks, lock and end times, and the vault balance
// (all from chain); prices are cross-checked against CoinGecko's own OHLCV for each picked token's pool.
// Liquidity has no public history, so the verifier keeps its own: on every run inside a league's start or end window
// it records each picked token's total liquidity from CoinGecko (kept between runs in the Actions cache), and
// before attesting it checks the oracle's snapshot medians against those records.
// What it still takes from the oracle's API: the draft pool and the format. A failed check means no attestation, and anyone can open a challenge.
// usage: VERIFIER_KEYPAIR='[...]' ORACLE=<address> node verify.mjs
import {
  address, appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createDefaultRpcTransport, createSolanaRpcFromTransport, createTransactionMessage,
  getAddressEncoder, getBase64EncodedWireTransaction, getI64Encoder, getProgramDerivedAddress, getSignatureFromTransaction, pipe,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
  type Address, type Base58EncodedBytes,
} from '@solana/kit'
import {
  EKOR_PROGRAM_ADDRESS, findVerifiersPda, getAttestInstruction, getBenchDecoder, getBenchSize, getEntryDecoder, getEntrySize,
  getLeagueDecoder, getLeagueSize,
} from '../../anchor/src/client/js/generated/index.ts'
import { median, payouts, splitFor, teamScore, type Obs } from '../src/score.ts'
import { checkBench, checkLineup, type Card } from '../src/universe.ts'
import { build, leaf } from '../src/merkle.ts'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const API = process.env.API_URL ?? 'https://ekor-api.vercel.app'
// CoinGecko's public onchain data without a key (GeckoTerminal API). api.coingecko.com's onchain endpoints now need one.
const CG = process.env.CG_ONCHAIN ?? 'https://api.geckoterminal.com/api/v2/networks/solana'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
// Protocol constants, not taken from the API: start price = median of the first 2h after lock, end = last 6h.
const START_WINDOW = 2 * 3_600_000, END_WINDOW = 6 * 3_600_000
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const DATA = process.env.VERIFIER_DATA ?? 'verifier-data'
// Leagues that lock after this moment must have the verifier's own liquidity records, or they are not attested.
export const RECORDING_SINCE = Date.parse('2026-12-15T06:00:00Z')
type Seen = { token: string; ts: number; liq: number }
const seenFile = (league: string) => `${DATA}/${league}.json`
const readSeen = (league: string): Seen[] => (existsSync(seenFile(league)) ? JSON.parse(readFileSync(seenFile(league), 'utf8')) : [])

// Record CoinGecko's total liquidity for the picked tokens of leagues that are inside a scoring window right now.
async function observe(league: Address, lockTs: number, endTs: number, picked: string[]) {
  const now = Date.now()
  const inWindow = (now >= lockTs && now <= lockTs + START_WINDOW) || (now >= endTs - END_WINDOW && now <= endTs)
  if (!inWindow || !picked.length) return 0
  const seen = readSeen(league)
  for (let i = 0; i < picked.length; i += 30) {
    const res = await cgGet(`/tokens/multi/${picked.slice(i, i + 30).join(',')}`)
    if (!res?.data) console.log(`${league}: CoinGecko returned no liquidity this run`)
    for (const d of res?.data ?? []) seen.push({ token: d.attributes.address, ts: now, liq: Number(d.attributes.total_reserve_in_usd) || 0 })
    await sleep(2500)
  }
  mkdirSync(DATA, { recursive: true })
  writeFileSync(seenFile(league), JSON.stringify(seen))
  return seen.length
}

// The oracle's liquidity medians must be within 35% of the verifier's own records for the same window.
export function liquidityCheck(d: any, seen: Seen[], picked: string[]): string | null {
  const mid = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[(s.length >> 1) - 1] + s[s.length >> 1]) / 2) : null }
  for (const token of picked)
    for (const [from, to] of [[d.lock_ts, d.lock_ts + d.start_window], [d.end_ts - d.end_window, d.end_ts]]) {
      const mine = mid(seen.filter((s) => s.token === token && s.ts >= from && s.ts <= to).map((s) => s.liq))
      const ours = mid((d.snapshots as { token: string; ts: number; liq: number }[]).filter((s) => s.token === token && s.ts >= from && s.ts <= to).map((s) => s.liq))
      if (mine == null) {
        if (d.lock_ts >= RECORDING_SINCE) return `no verifier record of ${token} in a scoring window` // fail closed
        continue // league locked before the verifier kept records
      }
      if (ours == null) return `no oracle liquidity for ${token}`
      if (mine === 0 ? ours > 1000 : Math.abs(ours / mine - 1) > 0.35) return `${token}: oracle liquidity ${Math.round(ours)} vs verifier ${Math.round(mine)}`
    }
  return null
}
// The public devnet RPC answers 429 under load: every call is retried with a growing pause instead of crashing the round.
const transport = createDefaultRpcTransport({ url: process.env.RPC_URL ?? 'https://api.devnet.solana.com' })
const rpc = createSolanaRpcFromTransport((async (req: any) => {
  for (let i = 0; ; i++) {
    try { return await transport(req) } catch (e: any) {
      if (i >= 6 || !/429|Too Many|fetch failed/i.test(String(e?.message) + JSON.stringify(e?.context ?? {}))) throw e
      await sleep(3000 * (i + 1))
    }
  }
}) as typeof transport)
const me = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(process.env.VERIFIER_KEYPAIR!)))
const oracle = address(process.env.ORACLE!)
const enc = getAddressEncoder()
const b64 = (data: any) => Buffer.from(data[0], 'base64')
const accounts = async (size: number, offset: bigint, key: Address) =>
  rpc.getProgramAccounts(EKOR_PROGRAM_ADDRESS, { encoding: 'base64', filters: [{ dataSize: BigInt(size) }, { memcmp: { offset, bytes: key as string as Base58EncodedBytes, encoding: 'base58' } }] }).send()

// Same rule as the oracle's final results: medians over the strict start and end windows.
export function recompute(d: any, entries: { entry: string; player: string; picks: string[]; captain: number; bench: string | null }[]) {
  const universe: Card[] = d.universe
  const tier = new Map(universe.map((u) => [u.token, u.tier]))
  const snaps = d.snapshots as { token: string; ts: number; price: number; liq: number }[] // deduplicated by the caller
  const window = (t: string, from: number, to: number): Obs => median(snaps.filter((s) => s.token === t && s.ts >= from && s.ts <= to))
  const obs = (t: string) => ({ start: window(t, d.lock_ts, d.lock_ts + d.start_window), end: window(t, d.end_ts - d.end_window, d.end_ts), tier: tier.get(t)! })
  const rows = entries
    .filter((e) => !d.invited || d.invited.includes(e.player))
    .map((e) => {
      if (checkLineup(e.picks, e.captain, universe)) return null
      const bench = e.bench && !checkBench(e.bench, e.picks, universe) ? obs(e.bench) : undefined
      return { entry: e.entry, score: teamScore(e.picks.map(obs), e.captain, bench).total }
    })
    .filter((r) => r !== null)
  const pay = payouts(rows, BigInt(d.pot), splitFor(d.format, rows.length))
  return build([...pay].map(([entry, amount]) => leaf(new Uint8Array(enc.encode(entry as Address)), amount))).root
}

// Prices from an independent source: the pool must belong to the picked token, and CoinGecko's own 15-minute
// closes over each window must have a median within 10% of the oracle's snapshot median.
async function cgGet(path: string) {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(CG + path, { headers: { accept: 'application/json' } })
    if (r.status === 429) {
      await sleep(15_000)
      continue
    }
    return r.ok ? r.json() : null
  }
  return null
}
export async function pricesCheck(d: any, picked: string[]): Promise<string | null> {
  const mid = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[(s.length >> 1) - 1] + s[s.length >> 1]) / 2) : 0 }
  for (const token of picked) {
    // The reference pool is the verifier's choice: the token's deepest pool on CoinGecko.
    if (!BASE58.test(token)) return `bad token address ${token}`
    const list = await cgGet(`/tokens/${token}/pools?page=1`)
    const pool = String(((list?.data ?? []) as any[]).sort((a, b) => Number(b.attributes.reserve_in_usd) - Number(a.attributes.reserve_in_usd))[0]?.attributes?.address ?? '')
    if (!BASE58.test(pool)) return `no CoinGecko pool for ${token}`
    for (const [from, to] of [[d.lock_ts, d.lock_ts + d.start_window], [d.end_ts - d.end_window, d.end_ts]]) {
      const ours = mid((d.snapshots as { token: string; ts: number; price: number }[]).filter((s) => s.token === token && s.ts >= from && s.ts <= to).map((s) => s.price))
      const o = await cgGet(`/pools/${pool}/ohlcv/minute?aggregate=15&before_timestamp=${Math.floor(to / 1000)}&limit=${Math.ceil((to - from) / 900_000) + 1}`)
      const theirs = mid(((o?.data?.attributes?.ohlcv_list ?? []) as number[][]).filter((c) => c[0] * 1000 >= from).map((c) => c[4]))
      if (!ours || !theirs) return `no prices for ${token} in a window`
      if (Math.abs(ours / theirs - 1) > 0.1) return `${token}: snapshot price ${ours} vs CoinGecko ${theirs}`
      await sleep(2500) // keyless rate limit
    }
  }
  return null
}

async function attest(league: Address, root: Uint8Array, settledAt: bigint) {
  const [attestation] = await getProgramDerivedAddress({ programAddress: EKOR_PROGRAM_ADDRESS, seeds: ['attest', enc.encode(league), enc.encode(me.address), root, getI64Encoder().encode(settledAt)] })
  if ((await rpc.getAccountInfo(attestation, { encoding: 'base64' }).send()).value) return 'already attested'
  const [verifiers] = await findVerifiersPda({ authority: oracle })
  const { value: bh } = await rpc.getLatestBlockhash().send()
  const tx = await pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(me, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions([getAttestInstruction({ verifier: me, league, verifiers, attestation, root })], m),
    (m) => signTransactionMessageWithSigners(m),
  )
  await rpc.sendTransaction(getBase64EncodedWireTransaction(tx), { encoding: 'base64', preflightCommitment: 'confirmed' }).send()
  return `attested, tx ${getSignatureFromTransaction(tx)}`
}

if (!process.env.VERIFY_LIB) {
  let mismatches = 0
  const leagues = (await accounts(getLeagueSize(), 8n, oracle)).map((a: any) => ({ address: a.pubkey as Address, l: getLeagueDecoder().decode(b64(a.account.data)) }))
  // ACTIVE_FILE tells the workflow to keep looping: a league's start window, or its end window and settlement, is
  // open or about to open (LEAD_MIN minutes ahead). GitHub's own schedule can't be relied on to land inside them.
  const lead = Number(process.env.LEAD_MIN || 40) * 60_000, at = Date.now()
  const active = leagues.some(({ l }) => {
    const lock = Number(l.lockTs) * 1000, end = Number(l.endTs) * 1000
    return end - lock > 86_400_000 / 2 && ((at >= lock - lead && at <= lock + START_WINDOW) || (at >= end - END_WINDOW - lead && at <= end + 90 * 60_000))
  })
  if (process.env.ACTIVE_FILE) active ? writeFileSync(process.env.ACTIVE_FILE, '1') : rmSync(process.env.ACTIVE_FILE, { force: true })
  // Own liquidity records for leagues in a scoring window (settled or not).
  for (const { address: league, l } of leagues) {
    const lockTs = Number(l.lockTs) * 1000, endTs = Number(l.endTs) * 1000
    if (Date.now() < lockTs || Date.now() > endTs) continue
    const picks = (await accounts(getEntrySize(), 8n, league)).flatMap((a: any) => getEntryDecoder().decode(b64(a.account.data)).picks.map(String))
    const benches = (await accounts(getBenchSize(), 8n, league)).map((a: any) => String(getBenchDecoder().decode(b64(a.account.data)).token))
    picks.push(...benches)
    const n = await observe(league, lockTs, endTs, [...new Set(picks)])
    if (n) console.log(`${league}: recorded liquidity, ${n} observations so far`)
  }
  for (const { address: league, l } of leagues.filter((x) => x.l.settledAt > 0n)) {
    const [done] = await getProgramDerivedAddress({ programAddress: EKOR_PROGRAM_ADDRESS, seeds: ['attest', enc.encode(league), enc.encode(me.address), new Uint8Array(l.root), getI64Encoder().encode(l.settledAt)] })
    if ((await rpc.getAccountInfo(done, { encoding: 'base64' }).send()).value) {
      console.log(`${league}: already attested`)
      continue
    }
    const res = await fetch(`${API}/verify/${league}`)
    if (!res.ok) {
      console.log(`${league}: no published data (${res.status}), skipped`)
      continue
    }
    const d = await res.json()
    // Times from the league account and protocol windows, not the API; snapshots deduplicated once for every check.
    d.lock_ts = Number(l.lockTs) * 1000
    d.end_ts = Number(l.endTs) * 1000
    d.start_window = START_WINDOW
    d.end_window = END_WINDOW
    const seen = new Set<string>()
    d.snapshots = (d.snapshots as { token: string; ts: number }[]).filter((s) => !seen.has(`${s.token}:${s.ts}`) && !!seen.add(`${s.token}:${s.ts}`))
    const benches = new Map((await accounts(getBenchSize(), 8n, league)).map((a: any) => {
      const b = getBenchDecoder().decode(b64(a.account.data))
      return [b.entry as string, b.token as string]
    }))
    const entries = (await accounts(getEntrySize(), 8n, league)).map((a: any) => {
      const e = getEntryDecoder().decode(b64(a.account.data))
      return { entry: a.pubkey as string, player: e.player as string, picks: e.picks.map(String), captain: e.captain, bench: benches.get(a.pubkey) ?? null }
    })
    const mine = recompute(d, entries)
    const posted = new Uint8Array(l.root)
    const { value: vault } = await rpc.getTokenAccountBalance(l.vault).send()
    if (BigInt(d.pot) > BigInt(vault.amount)) { // not attested yet, so nothing has been claimed
      mismatches++
      console.log(`${league}: the pot (${d.pot}) is more than the vault holds (${vault.amount})`)
      continue
    }
    const priced = await pricesCheck(d, [...new Set(entries.flatMap((e) => [...e.picks, ...(e.bench ? [e.bench] : [])]))].filter((t) => d.universe.some((u: any) => u.token === t)))
    if (priced) {
      mismatches++
      console.log(`${league}: price check failed, ${priced}`)
      continue
    }
    const pickedAll = [...new Set(entries.flatMap((e) => [...e.picks, ...(e.bench ? [e.bench] : [])]))]
    const liquid = liquidityCheck(d, readSeen(league), pickedAll)
    if (liquid) {
      mismatches++
      console.log(`${league}: liquidity check failed, ${liquid}`)
      continue
    }
    if (Buffer.compare(Buffer.from(mine), Buffer.from(posted)) !== 0) {
      mismatches++
      console.log(`${league}: MISMATCH, posted ${Buffer.from(posted).toString('hex').slice(0, 16)}… recomputed ${Buffer.from(mine).toString('hex').slice(0, 16)}…`)
      continue
    }
    console.log(`${league}: root matches, ${await attest(league, posted, l.settledAt)}`)
  }
  if (mismatches) process.exit(1) // a failed run is the alarm: anyone can open a challenge
}
