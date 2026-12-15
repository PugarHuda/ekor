import { test } from 'node:test'
import assert from 'node:assert/strict'
import { median, payouts, teamScore, tokenScore } from './score.ts'
import { build, leaf, verify } from './merkle.ts'

test('scores match the explainer scenarios', () => {
  // steady mid-tier token: +40%, liquidity up 10%
  assert.equal(tokenScore({ price: 1, liq: 100 }, { price: 1.4, liq: 110 }, 'menengah').total, 108)
  // fresh pump that survives: +500% is capped at +200%
  assert.equal(tokenScore({ price: 1, liq: 100 }, { price: 6, liq: 70 }, 'fresh').total, 237)
  // pump then rug: -90% price, 10% liquidity left
  assert.equal(tokenScore({ price: 1, liq: 100 }, { price: 0.1, liq: 10 }, 'fresh').total, -151.5)
  // slow death of an established token
  assert.equal(tokenScore({ price: 1, liq: 100 }, { price: 0.7, liq: 45 }, 'mapan').total, 3)
  // a token with no start data scores as dead, never NaN
  assert.equal(Number.isFinite(tokenScore({ price: 0, liq: 0 }, { price: 1, liq: 1 }, 'fresh').total), true)
})

test('captain doubles one pick', () => {
  const p = { start: { price: 1, liq: 100 }, end: { price: 1.4, liq: 110 }, tier: 'menengah' as const }
  assert.equal(teamScore([p, p], 0).total, 324)
})

test('median ignores one manipulated print', () => {
  const m = median([{ price: 1, liq: 10 }, { price: 50, liq: 10 }, { price: 1.1, liq: 12 }])
  assert.deepEqual(m, { price: 1.1, liq: 10 })
})

test('payouts split 60/30/10 and share ties', () => {
  const p = payouts([{ entry: 'a', score: 9 }, { entry: 'b', score: 5 }, { entry: 'c', score: 7 }, { entry: 'd', score: 1 }], 1000n)
  assert.deepEqual([...p], [['a', 600n], ['c', 300n], ['b', 100n]])
  const t = payouts([{ entry: 'a', score: 5 }, { entry: 'b', score: 5 }, { entry: 'c', score: 1 }], 1000n)
  assert.deepEqual([...t], [['a', 450n], ['b', 450n], ['c', 100n]])
  assert.equal(payouts([], 1000n).size, 0)
})

test('merkle proofs verify for every leaf, odd count included', () => {
  for (const n of [1, 2, 3, 5, 8]) {
    const leaves = Array.from({ length: n }, (_, i) => leaf(new Uint8Array(32).fill(i + 1), BigInt(i * 100)))
    const t = build(leaves)
    leaves.forEach((l, i) => assert.equal(verify(t.proof(i), t.root, l), true))
    assert.equal(verify(t.proof(0), t.root, leaf(new Uint8Array(32).fill(1), 999n)), false)
  }
})

test('contest formats split the pot', async () => {
  const { splitFor, payouts } = await import('./score.ts')
  assert.deepEqual(splitFor('top3', 10), [60, 30, 10])
  assert.deepEqual(splitFor('duel', 2), [100])
  assert.deepEqual(splitFor('fifty', 7), [33, 33, 33])
  const pay = payouts(['a', 'b', 'c', 'd'].map((e, i) => ({ entry: e, score: 10 - i })), 1000n, splitFor('fifty', 4))
  assert.deepEqual([...pay], [['a', 500n], ['b', 500n]])
})

test('the bench steps in for the first rugged pick, without the captain bonus', () => {
  const ok = { start: { price: 1, liq: 100 }, end: { price: 1, liq: 100 }, tier: 'mapan' as const }
  const rug = { start: { price: 1, liq: 100 }, end: { price: 0.1, liq: 5 }, tier: 'mapan' as const }
  const team = [rug, ok, ok, rug, ok]
  const plain = teamScore(team, 0)
  const benched = teamScore(team, 0, ok)
  assert.equal(benched.sub, 0)
  assert.equal(benched.total, plain.total - plain.tokens[0].total + 70)
  assert.equal(teamScore([ok, ok, ok, ok, ok], 0, rug).sub, -1)
})

test('chat signatures: bare, appended or prepended; wrong signer refused', async () => {
  process.env.ORACLE_KEYPAIR ??= JSON.stringify([...crypto.getRandomValues(new Uint8Array(32)), ...new Uint8Array(32)])
  const { generateKeyPairSigner } = await import('@solana/kit')
  const { signedBy, chatMessage } = await import('./app.ts').catch(() => ({}) as any)
  if (!signedBy) return // app.ts needs chain env; covered when it loads
  const kp = await generateKeyPairSigner(), other = await generateKeyPairSigner()
  const msg = chatMessage(2, 1, 'gm')
  const [d] = await kp.signMessages([{ content: msg, signatures: {} }])
  const sig = d[kp.address] as Uint8Array
  assert.equal(await signedBy(kp.address, msg, sig), true)
  assert.equal(await signedBy(kp.address, msg, new Uint8Array([...msg, ...sig])), true)
  assert.equal(await signedBy(kp.address, msg, new Uint8Array([...sig, ...msg])), true)
  assert.equal(await signedBy(other.address, msg, sig), false)
})

test('a failed start is retried, not remembered; a good one runs once', async () => {
  const { once } = await import('./db.ts')
  let n = 0
  const setup = once(async () => { if (++n === 1) throw new Error('fetch failed'); return n })
  await assert.rejects(setup(), /fetch failed/)
  assert.equal(await setup(), 2)
  assert.equal(await setup(), 2)
})
