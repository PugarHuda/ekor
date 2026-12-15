// Independent verifier (runs in GitHub Actions with its own key, not on the Ekor server).
// For every settled league of the oracle it reads the entries and bench picks straight from chain, takes the
// public snapshots from the API, recomputes every score and the payout merkle root with the open scoring code,
// and attests onchain only if its root equals the one the oracle posted. Mismatches are reported, never attested.
// usage: VERIFIER_KEYPAIR='[...]' ORACLE=<address> node verify.mjs
import {
  address, appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createSolanaRpc, createTransactionMessage,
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

const API = process.env.API_URL ?? 'https://ekor-api.vercel.app'
const rpc = createSolanaRpc(process.env.RPC_URL ?? 'https://api.devnet.solana.com')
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
  const seen = new Set<string>()
  const snaps = (d.snapshots as { token: string; ts: number; price: number; liq: number }[]).filter((s) => !seen.has(s.token + s.ts) && seen.add(s.token + s.ts))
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

if (import.meta.url.endsWith(process.argv[1]?.split(/[\\/]/).pop() ?? '')) {
  let mismatches = 0
  const leagues = (await accounts(getLeagueSize(), 8n, oracle)).map((a: any) => ({ address: a.pubkey as Address, l: getLeagueDecoder().decode(b64(a.account.data)) }))
  for (const { address: league, l } of leagues.filter((x) => x.l.settledAt > 0n)) {
    const res = await fetch(`${API}/verify/${league}`)
    if (!res.ok) {
      console.log(`${league}: no published data (${res.status}), skipped`)
      continue
    }
    const d = await res.json()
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
    if (Buffer.compare(Buffer.from(mine), Buffer.from(posted)) !== 0) {
      mismatches++
      console.log(`${league}: MISMATCH, posted ${Buffer.from(posted).toString('hex').slice(0, 16)}… recomputed ${Buffer.from(mine).toString('hex').slice(0, 16)}…`)
      continue
    }
    console.log(`${league}: root matches, ${await attest(league, posted, l.settledAt)}`)
  }
  if (mismatches) process.exit(1) // a failed run is the alarm: anyone can open a challenge
}
