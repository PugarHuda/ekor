// Devnet check of the business instructions: a paid league with two players -> settle -> take_rake moves exactly
// 5% of the entry fees to Ekor's account -> a second take_rake fails -> refund is refused for a settled league.
// usage (from server/): bundle with esbuild, then node --env-file=.env scripts/devnet-rake.mjs
import assert from 'node:assert/strict'
import { address, generateKeyPairSigner, getAddressEncoder, getBase64EncodedWireTransaction, getBase64Encoder, getTransactionDecoder, partiallySignTransaction, createNoopSigner, type KeyPairSigner } from '@solana/kit'
import * as chain from '../src/chain.ts'
import { build, leaf } from '../src/merkle.ts'
import { findEntryPda, fetchLeague, getRefundInstruction } from '../../anchor/src/client/js/generated/index.ts'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function signAndSend(b64: string, who: KeyPairSigner) {
  const signed = await partiallySignTransaction([who.keyPair], getTransactionDecoder().decode(getBase64Encoder().encode(b64)))
  const sig = await chain.rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: 'base64', preflightCommitment: 'confirmed' }).send()
  for (let i = 0; i < 40; i++) {
    const s = (await chain.rpc.getSignatureStatuses([sig]).send()).value[0]
    if (s?.err) throw new Error(`failed: ${JSON.stringify(s.err)}`)
    if (s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized') return sig
    await sleep(1500)
  }
  throw new Error('not confirmed')
}
const balance = async (a: any) => BigInt((await chain.rpc.getTokenAccountBalance(a).send()).value.amount)

const mint = address(process.env.MINT!)
const FEE = 10_000_000n // 10 SKR
const id = BigInt(800_000 + Math.floor(Math.random() * 99_000))
const now = Date.now()
const league = await chain.createLeague({ id, mint, entryFee: FEE, lockTs: now + 45_000, endTs: now + 75_000, disputeSecs: 120, maxEntries: 5, requireSgt: false })
console.log('paid league', league)
const players = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()])
const tokens = await Promise.all(Array.from({ length: 5 }, async () => (await generateKeyPairSigner()).address))
for (const p of players) {
  await chain.mintDemo(mint, p.address, 20_000_000n)
  await signAndSend(await chain.enterTx(league, p.address, tokens, 0), p)
}
const vault = (await fetchLeague(chain.rpc, league)).data.vault
assert.equal(await balance(vault), 2n * FEE)
const rake = await chain.rakeOf(league)
assert.equal(rake.amount, 1_000_000n) // 5% of 20 SKR
console.log('two players paid 10 SKR each; rake due', rake.amount)

while (Date.now() < now + 78_000) await sleep(2000)
const pot = (await chain.pot(league)) - rake.pending
const [e0] = await findEntryPda({ league, identity: players[0].address })
const tree = build([leaf(new Uint8Array(getAddressEncoder().encode(e0)), pot)])
await chain.settle(league, tree.root, new Uint8Array(32).fill(9))
const treasury = await chain.ata(chain.oracle.address, mint)
const before = await chain.accountExists(treasury) ? await balance(treasury) : 0n
await chain.takeRake(league)
assert.equal((await balance(treasury)) - before, 1_000_000n)
assert.equal(await balance(vault), 19_000_000n) // the posted payout is exactly what is left
console.log('rake taken: 1 SKR to Ekor, 19 SKR left for the winner')
assert.equal(await chain.takeRake(league), null) // already taken (the server skips it)
console.log('second rake skipped')

// refund: refused, the league was settled (and it is not a week after the end)
const p = players[1]
const [e1] = await findEntryPda({ league, identity: p.address })
const ix = getRefundInstruction({ player: createNoopSigner(p.address), league, entry: e1, mint, playerToken: await chain.ata(p.address, mint), vault })
await assert.rejects(chain.sendAs(p, [ix]))
console.log('refund refused for a settled league: devnet rake check passed')
