// Devnet end-to-end check of the bench and challenge instructions against the deployed program:
// short league -> enter with a bench -> late swap -> settle -> challenge -> claim refused -> rejected ->
// claim refused without attestations -> oracle and admin attest (2 of 3) -> claim pays.
// usage (from server/): node --env-file=.env scripts/devnet-challenge.ts
import assert from 'node:assert/strict'
import {
  address, generateKeyPairSigner, getBase64EncodedWireTransaction, getBase64Encoder, getTransactionDecoder, getAddressEncoder,
  partiallySignTransaction, type KeyPairSigner,
} from '@solana/kit'
import * as chain from '../src/chain.ts'
import { build, leaf } from '../src/merkle.ts'
import { findBenchPda, findEntryPda, fetchBench, fetchEntry } from '../../anchor/src/client/js/generated/index.ts'
import { createKeyPairSignerFromBytes } from '@solana/kit'
import { readFileSync } from 'node:fs'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
// The public devnet RPC rate-limits (429): retry those, fail on anything else.
async function retry<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn()
    } catch (e: any) {
      if (i >= 6 || !String(e?.message ?? e).includes('429')) throw e
      await sleep(4000 * (i + 1))
    }
  }
}
async function signAndSend(b64: string, who: KeyPairSigner) {
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(b64))
  const signed = await partiallySignTransaction([who.keyPair], tx)
  const sig = await chain.rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: 'base64', preflightCommitment: 'confirmed' }).send()
  for (let i = 0; i < 40; i++) {
    const s = (await chain.rpc.getSignatureStatuses([sig]).send()).value[0]
    if (s?.err) throw new Error(`failed: ${JSON.stringify(s.err)}`)
    if (s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized') return sig
    await sleep(1500)
  }
  throw new Error('not confirmed')
}

const mint = address(process.env.MINT!)
const id = BigInt(900_000 + Math.floor(Math.random() * 99_000))
const now = Date.now()
const league = await retry(() => chain.createLeague({ id, mint, entryFee: 0n, lockTs: now + 40_000, endTs: now + 70_000, disputeSecs: 90, maxEntries: 5, requireSgt: false }))
await retry(() => chain.fundLeague(league, 100_000_000n))
console.log('league', league)

const player = await generateKeyPairSigner()
const tokens = await Promise.all(Array.from({ length: 6 }, async () => (await generateKeyPairSigner()).address))
await signAndSend(await chain.enterTx(league, player.address, tokens.slice(0, 5), 0, tokens[5]), player)
const [entry] = await findEntryPda({ league, identity: player.address })
const [benchPda] = await findBenchPda({ entry })
assert.equal((await fetchBench(chain.rpc, benchPda)).data.token, tokens[5])
assert.equal((await chain.benchesOf(league)).get(entry), tokens[5])
console.log('entered with a bench pick')

const fresh = (await generateKeyPairSigner()).address
await signAndSend(await chain.swapTx(league, entry, player.address, 2, fresh), player)
assert.equal((await fetchEntry(chain.rpc, entry)).data.picks[2], fresh)
await assert.rejects(signAndSend(await chain.swapTx(league, entry, player.address, 1, tokens[5]), player)) // the bench token
console.log('late swap works, and refuses the bench token')

while (Date.now() < now + 72_000) await sleep(2000)
const amount = 60_000_000n
const tree = build([leaf(new Uint8Array(getAddressEncoder().encode(entry)), amount)])
await chain.settle(league, tree.root, new Uint8Array(32).fill(7))
console.log('settled')

await chain.mintDemo(mint, player.address, 10_000_000n) // the bond
await signAndSend(await chain.challengeTx(league, player.address, new Uint8Array(32).fill(1)), player)
assert.equal((await chain.challengeOf(league))?.resolved, false)
console.log('challenge open')

while (Date.now() < now + 72_000 + 92_000) await sleep(2000) // past the dispute window: only the challenge holds the claim
await assert.rejects(signAndSend(await chain.claimTx(league, entry, player.address, amount, tree.proof(0)), player))
console.log('claim refused while the challenge is open')

await chain.resolveChallenge(league, false, new Uint8Array(32), new Uint8Array(32))
assert.equal(await chain.challengeOf(league), null) // closed
console.log('rejected challenge closed')

await assert.rejects(signAndSend(await chain.claimTx(league, entry, player.address, amount, tree.proof(0)), player))
await retry(() => chain.attest(league)) // the oracle: 1 of 2
await assert.rejects(signAndSend(await chain.claimTx(league, entry, player.address, amount, tree.proof(0)), player))
console.log('claim refused with 0 and with 1 attestation')
const admin = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(new URL('../../keys/verifier-admin.json', import.meta.url), 'utf8'))))
await retry(async () => chain.sendAs(chain.oracle, [(await import('@solana-program/system')).getTransferSolInstruction({ source: chain.oracle, destination: admin.address, amount: 20_000_000n })]))
await retry(() => chain.attest(league, admin)) // 2 of 2
await retry(async () => signAndSend(await chain.claimTx(league, entry, player.address, amount, tree.proof(0)), player))
console.log('2 of 3 attested, claim paid: devnet check passed')
