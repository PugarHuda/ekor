// Ekor's demo wallets: real entries in a public league, each playing a different strategy, labelled "Ekor demo"
// on the board so nobody mistakes them for players. Fees and rent are sponsored like any player's entry.
// Run: npx esbuild scripts/demo-bots.ts --bundle --platform=node --format=esm --packages=external --outfile=scripts/demo-bots.mjs
//      node --env-file=.env scripts/demo-bots.mjs <leagueId>
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createKeyPairSignerFromBytes, getBase64EncodedWireTransaction, getBase64Encoder, getTransactionDecoder, partiallySignTransaction, getSignatureFromTransaction } from '@solana/kit'
import { webcrypto } from 'node:crypto'
import * as chain from '../src/chain.ts'
import { searchTeam, type Card } from '../src/universe.ts'
const chatMessage = (league: number, ts: number, text: string) => new TextEncoder().encode(`Ekor chat\nleague:${league}\nts:${ts}\n${text}`) // as in app.ts

const API = 'https://ekor-api.vercel.app'
const id = Number(process.argv[2] ?? 2)
const FILE = new URL('../../keys/demo-bots.json', import.meta.url)
const STRATS: { label: string; order: (u: Card[]) => Card[]; say?: string }[] = [
  { label: 'Volume chaser', order: (u) => [...u].sort((a, b) => b.vol24 - a.vol24), say: 'Volume is the only thing that never lies. Five busiest pools, locked.' },
  { label: 'Fresh hunter', order: (u) => [...u].sort((a, b) => (a.tier === 'fresh' ? 0 : 1) - (b.tier === 'fresh' ? 0 : 1) || b.liq - a.liq), say: 'Fresh pools, deepest first. Either I win or I learn what a rug feels like.' },
  { label: 'Dip buyer', order: (u) => [...u].sort((a, b) => a.change24 - b.change24) },
  { label: 'Momentum', order: (u) => [...u].sort((a, b) => b.change24 - a.change24), say: 'Riding whatever pumped yesterday. Price gains are capped though, so the liquidity has to hold.' },
  { label: 'Old guard', order: (u) => [...u].sort((a, b) => b.ageDays - a.ageDays) },
  { label: 'Wildcard', order: (u) => [...u].sort(() => Math.random() - 0.5) },
]

const keys: number[][] = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : []
while (keys.length < STRATS.length) {
  const kp = await webcrypto.subtle.generateKey({ name: 'Ed25519' } as any, true, ['sign', 'verify']) as CryptoKeyPair
  const pk = new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', kp.privateKey)).slice(-32)
  const pub = new Uint8Array(await webcrypto.subtle.exportKey('raw', kp.publicKey))
  keys.push([...pk, ...pub])
}
writeFileSync(FILE, JSON.stringify(keys)) // gitignored, with the other keys

const league = await (await fetch(`${API}/leagues/${id}`)).json() as { address: string; universe: Card[]; status: string }
if (league.status !== 'open') throw new Error(`league ${id} is ${league.status}`)
const board = await (await fetch(`${API}/leagues/${id}/board`)).json() as { rows: { player: string }[] }
const already = new Set(board.rows.map((r) => r.player))
const bots = await Promise.all(keys.map((k) => createKeyPairSignerFromBytes(Uint8Array.from(k))))

const res = await fetch(`${API}/admin/demo-players`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.ADMIN_TOKEN}` },
  body: JSON.stringify({ players: bots.map((b, i) => ({ player: b.address, label: `Ekor demo: ${STRATS[i].label}` })) }) })
console.log('labels', res.status)

for (const [i, bot] of bots.entries()) {
  if (already.has(bot.address)) { console.log(`${STRATS[i].label}: already in`); continue }
  const team = searchTeam(league.universe, STRATS[i].order(league.universe))
  if (!team) { console.log(`${STRATS[i].label}: no legal team`); continue }
  const captain = Math.floor(Math.random() * 5)
  const cheap = league.universe.filter((c) => c.cost <= 12 && !team.picks.includes(c.token))
  const bench = i % 2 === 0 && cheap.length ? cheap[0].token : undefined
  const b64 = await chain.enterTx(league.address as any, bot.address, team.picks as any, captain, bench as any)
  const tx = await partiallySignTransaction([bot.keyPair], getTransactionDecoder().decode(getBase64Encoder().encode(b64)))
  await chain.rpc.sendTransaction(getBase64EncodedWireTransaction(tx), { encoding: 'base64' }).send()
  console.log(`${STRATS[i].label}: entered, ${getSignatureFromTransaction(tx)}`)
  await new Promise((r) => setTimeout(r, 2500))
}
await new Promise((r) => setTimeout(r, 15_000))
await fetch(`${API}/leagues/${id}/sync`, { method: 'POST' })
for (const [i, bot] of bots.entries()) {
  if (!STRATS[i].say) continue
  const ts = Date.now(), text = STRATS[i].say!
  const [sig] = await bot.signMessages([{ content: chatMessage(id, ts, text), signatures: {} }])
  const r = await fetch(`${API}/leagues/${id}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ player: bot.address, text, ts, signed: Buffer.from(sig[bot.address]).toString('base64') }) })
  console.log(`${STRATS[i].label} chat`, r.status)
  await new Promise((r) => setTimeout(r, 11_000))
}
