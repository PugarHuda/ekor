import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildUniverse, checkLineup, costOf, indexTeam, randomTeam, tierOf } from './universe.ts'

const now = Date.parse('2026-12-14T00:00:00Z')
const row = (token: string, o: Partial<{ liq: number; vol24: number; fdv: number; ageDays: number }> = {}) => ({
  token, symbol: token.toUpperCase(), name: token, image: null, price: 1, liq: o.liq ?? 100_000, vol24: o.vol24 ?? 50_000,
  fdv: o.fdv ?? 5e6, mcap: 0, poolCreated: now - (o.ageDays ?? 30) * 86_400_000, pool: 'p' + token, change24: 0,
})

test('tiers and costs', () => {
  assert.equal(tierOf(row('a', { ageDays: 2 }), now), 'fresh')
  assert.equal(tierOf(row('a', { fdv: 80e6 }), now), 'mapan')
  assert.equal(tierOf(row('a'), now), 'menengah')
  assert.equal(costOf(30_000), 10)
  assert.equal(costOf(3_000_000), 20)
  assert.equal(costOf(1), 8)
  assert.equal(costOf(3_000_000, 24_000_000), 23) // hot: turns over 8x its depth
  assert.equal(costOf(3_000_000, 300_000), 18) // sleepy
})

test('universe drops majors, thin pools and keeps the deepest pool per token', () => {
  const u = buildUniverse([
    row('So11111111111111111111111111111111111111112'),
    row('thin', { liq: 5_000 }),
    row('big', { fdv: 5e9 }),
    row('x', { liq: 50_000 }),
    row('x', { liq: 900_000 }),
  ], now)
  assert.deepEqual(u.map((c) => c.token), ['x'])
  assert.equal(u[0].liq, 900_000)
  const dup = buildUniverse([{ ...row('m1', { liq: 60_000 }), symbol: 'CURSE' }, { ...row('m2', { liq: 180_000 }), symbol: 'curse' }], now)
  assert.deepEqual(dup.map((c) => c.token), ['m2'])
})

test('lineup rules', () => {
  const u = buildUniverse(['a', 'b', 'c', 'd', 'e', 'f'].map((t, i) => row(t, { ageDays: i === 0 ? 1 : 30, fdv: i >= 3 ? 80e6 : 5e6 })), now)
  assert.equal(checkLineup(['a', 'b', 'c', 'd', 'e'], 0, u), null)
  assert.match(checkLineup(['b', 'c', 'd', 'e', 'f'], 0, u)!, /Fresh/)
  assert.match(checkLineup(['a', 'b', 'd', 'e', 'f'], 0, u)!, /Established/)
  assert.match(checkLineup(['a', 'a', 'c', 'd', 'e'], 0, u)!, /duplicate/)
  assert.match(checkLineup(['a', 'b', 'c', 'd', 'zz'], 0, u)!, /not in the draft pool/)
  assert.match(checkLineup(['a', 'b', 'c', 'd', 'e'], 7, u)!, /captain/)
})

test('the Ekor Index is a valid lineup of the deepest pools', () => {
  const u = buildUniverse(
    Array.from({ length: 20 }, (_, i) => row('t' + i, { liq: 40_000 * 1.6 ** i, ageDays: i % 7 === 0 ? 2 : 30, fdv: i > 15 ? 80e6 : 5e6 })),
    now,
  )
  const idx = indexTeam(u)!
  assert.equal(checkLineup(idx.picks, idx.captain, u), null)
  assert.ok(u.find((c) => c.token === idx.picks[0])!.liq >= u.find((c) => c.token === idx.picks[4])!.liq)
  assert.equal(indexTeam(u.filter((c) => c.tier !== 'fresh')), null)
})

test('quick picks are legal lineups', () => {
  const u = buildUniverse(
    Array.from({ length: 20 }, (_, i) => row('t' + i, { liq: 40_000 * 1.6 ** i, ageDays: i % 7 === 0 ? 2 : 30, fdv: i > 15 ? 80e6 : 5e6 })),
    now,
  )
  let seed = 1
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let k = 0; k < 20; k++) {
    const t = randomTeam(u, rnd)!
    assert.equal(checkLineup(t.picks, t.captain, u), null)
  }
})
