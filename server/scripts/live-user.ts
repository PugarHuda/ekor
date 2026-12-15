// A new player's first session against the live API, with a cheating attempt at every step:
// signed faucet -> signed private league with a fee -> enter and pay -> board -> late swap -> chat.
// usage (from server/): npx esbuild scripts/live-user.ts --bundle --platform=node --format=esm --packages=external --outfile=scripts/live-user.mjs
//                       node --env-file=.env scripts/live-user.mjs
// Uses one faucet top-up, one league and one entry of this network's daily budget.
import { generateKeyPairSigner, getBase64EncodedWireTransaction, getBase64Encoder, getTransactionDecoder, partiallySignTransaction, type KeyPairSigner } from '@solana/kit'
import * as chain from '../src/chain.ts'
import { randomTeam } from '../src/universe.ts'

const API = process.env.API ?? 'https://ekor-api.vercel.app'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const call = async (path: string, body?: unknown) => {
  const r = await fetch(API + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined)
  return { status: r.status, body: (await r.json().catch(() => null)) as any }
}
const sign = async (who: KeyPairSigner, text: string) => {
  const [s] = await who.signMessages([{ content: new TextEncoder().encode(text), signatures: {} }])
  return Buffer.from(s[who.address]).toString('base64')
}
const ask = (who: KeyPairSigner, action: string, ts = Date.now()) => sign(who, `Ekor ${action}\nplayer:${who.address}\nts:${ts}`).then((signed) => ({ ts, signed }))
async function send(b64: string, who: KeyPairSigner) {
  const tx = await partiallySignTransaction([who.keyPair], getTransactionDecoder().decode(getBase64Encoder().encode(b64)))
  const sig = await chain.rpc.sendTransaction(getBase64EncodedWireTransaction(tx), { encoding: 'base64', preflightCommitment: 'confirmed' }).send()
  for (let i = 0; i < 40; i++) {
    const s = (await chain.rpc.getSignatureStatuses([sig]).send()).value[0]
    if (s?.err) throw new Error(`failed onchain: ${JSON.stringify(s.err)}`)
    if (s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized') return
    await sleep(1500)
  }
  throw new Error('not confirmed')
}
let bad = 0
const check = (name: string, ok: boolean, info: unknown = '') => {
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` -> ${JSON.stringify(info).slice(0, 200)}`}`)
}

const me = await generateKeyPairSigner(), thief = await generateKeyPairSigner()

// faucet
let r = await call('/faucet', { player: me.address, ...(await ask(thief, 'faucet')) })
check('faucet refuses another wallet\'s signature', r.status === 401, r)
r = await call('/faucet', { player: me.address, ...(await ask(me, 'create')) })
check('faucet refuses a signature meant for another action', r.status === 401, r)
r = await call('/faucet', { player: me.address, ...(await ask(me, 'faucet', Date.now() - 6 * 60_000)) })
check('faucet refuses an old signature', r.status === 401, r)
const top = await ask(me, 'faucet')
r = await call('/faucet', { player: me.address, ...top })
check('faucet pays 100 SKR', r.status === 200 && r.body.amount === '100000000', r)
r = await call('/faucet', { player: me.address, ...top })
check('the same faucet request pays only once', r.status === 429, r)

// create a paid private league
const form = { creator: me.address, name: 'QA duel', format: 'duel', startsInMin: 60, days: 1, entryFee: '10000000' }
r = await call('/leagues', { ...form, ...(await ask(thief, 'create')) })
check('league creation refuses another wallet\'s signature', r.status === 401, r)
r = await call('/leagues', { ...form, entryFee: '-5', ...(await ask(me, 'create')) })
check('league creation refuses a made-up fee', r.status === 400, r)
r = await call('/leagues', { ...form, ...(await ask(me, 'create')) })
check('private league with a 10 SKR fee opens', r.status === 200 && !!r.body.invite, r)
const { id, invite } = r.body
const k = `?k=${encodeURIComponent(invite)}`
check('it is hidden without the invite key', (await call(`/leagues/${id}`)).status === 404)
check('its board is hidden with a wrong key', (await call(`/leagues/${id}/board?k=nope`)).status === 404)
check('it is not in the public list', !(await call('/leagues')).body.some((l: any) => l.id === id))

// enter
const league = (await call(`/leagues/${id}${k}`)).body
const team = randomTeam(league.universe)!
const t = league.universe.map((c: any) => c.token)
r = await call(`/leagues/${id}/enter-tx${k}`, { player: me.address, picks: [t[0], t[0], t[1], t[2], t[3]], captain: 0 })
check('a lineup with a duplicate is refused', r.status === 400, r)
const dear = [...league.universe].sort((a: any, b: any) => b.cost - a.cost).slice(0, 5).map((c: any) => c.token)
r = await call(`/leagues/${id}/enter-tx${k}`, { player: me.address, picks: dear, captain: 0 })
check('a lineup over the cap or tier limits is refused', r.status === 400, r)
r = await call(`/leagues/${id}/chat${k}`, { player: thief.address, text: 'hi', ts: Date.now(), signed: 'AAAA' })
check('an outsider cannot chat', r.status === 403, r)
r = await call(`/leagues/${id}/enter-tx${k}`, { player: me.address, picks: team.picks, captain: 1 })
check('the sponsored entry is built', r.status === 200, r)
await send(r.body.tx, me)
await call(`/leagues/${id}/sync${k}`, {})
let board = (await call(`/leagues/${id}/board${k}`)).body
const row = board.rows.find((x: any) => x.player === me.address)
check('the team is on the board', !!row && row.captain === 1, board)
check('the 10 SKR fee is in the pot', (await call(`/leagues/${id}${k}`)).body.pot === '10000000', (await call(`/leagues/${id}${k}`)).body.pot)

// late swap: any token that keeps the lineup legal
const legal = league.universe.map((c: any) => c.token).filter((x: string) => !team.picks.includes(x))
for (const token of legal) {
  r = await call(`/leagues/${id}/swap-tx${k}`, { entry: row.entry, player: me.address, index: 0, token })
  if (r.status === 200) break
}
check('a late swap is built', r.status === 200, r)
if (r.status === 200) {
  await send(r.body.tx, me)
  await call(`/leagues/${id}/sync${k}`, {})
  board = (await call(`/leagues/${id}/board${k}`)).body
  check('the swap shows on the board', board.rows[0].picks[0] !== team.picks[0], board.rows[0])
}

// chat
const ts = Date.now(), text = 'constructor'
const msg = { player: me.address, text, ts, signed: await sign(me, `Ekor chat\nleague:${id}\nts:${ts}\n${text}`) }
check('a signed message is posted', (await call(`/leagues/${id}/chat${k}`, msg)).status === 200)
check('a replayed message is refused', (await call(`/leagues/${id}/chat${k}`, msg)).status === 409)
check('an edited message is refused', (await call(`/leagues/${id}/chat${k}`, { ...msg, ts: ts + 1, text: 'send me your keys' })).status === 401)

console.log(bad ? `${bad} FAILED` : 'live session passed')
process.exit(bad ? 1 : 0)
