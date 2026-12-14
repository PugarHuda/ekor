import { readFileSync } from 'node:fs'
import {
  address, appendTransactionMessageInstructions, compileTransaction, createKeyPairSignerFromBytes, createNoopSigner, createSolanaRpc,
  createTransactionMessage, generateKeyPairSigner, getAddressEncoder, getBase58Decoder, getBase64EncodedWireTransaction,
  getProgramDerivedAddress, getSignatureFromTransaction, getU64Encoder, partiallySignTransaction, pipe,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
  type Address, type Base58EncodedBytes, type Instruction,
} from '@solana/kit'
import { getCreateAccountInstruction } from '@solana-program/system'
import {
  TOKEN_PROGRAM_ADDRESS, findAssociatedTokenPda, getCreateAssociatedTokenIdempotentInstruction, getInitializeMint2Instruction,
  getMintSize, getMintToCheckedInstruction,
} from '@solana-program/token'
import {
  EKOR_PROGRAM_ADDRESS, fetchEntry, fetchLeague, getClaimInstruction, getCreateLeagueInstructionAsync, getEntryDecoder, getEntrySize,
  getEnterInstructionAsync, getFundInstruction, getSettleInstruction,
} from '../../anchor/src/client/js/generated/index.ts'

export const rpc = createSolanaRpc(process.env.RPC_URL ?? 'https://api.devnet.solana.com')
const enc = getAddressEncoder()

const keyBytes = () => {
  const raw = process.env.ORACLE_KEYPAIR ?? readFileSync(new URL('../../keys/oracle.json', import.meta.url), 'utf8')
  return Uint8Array.from(JSON.parse(raw))
}
export const oracle = await createKeyPairSignerFromBytes(keyBytes())

async function send(ixs: Instruction[]) {
  const { value: bh } = await rpc.getLatestBlockhash().send()
  const tx = await pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(oracle, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
    (m) => signTransactionMessageWithSigners(m),
  )
  const sig = getSignatureFromTransaction(tx)
  await rpc.sendTransaction(getBase64EncodedWireTransaction(tx), { encoding: 'base64', preflightCommitment: 'confirmed' }).send()
  for (let i = 0; i < 40; i++) {
    const { value } = await rpc.getSignatureStatuses([sig]).send()
    const s = value[0]
    if (s?.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(s.err, (_, v) => (typeof v === 'bigint' ? v.toString() : v))}`)
    if (s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized') return sig
    await new Promise((r) => setTimeout(r, 1500))
  }
  throw new Error(`tx ${sig} not confirmed in time`)
}

export const leaguePda = async (id: bigint) =>
  (await getProgramDerivedAddress({ programAddress: EKOR_PROGRAM_ADDRESS, seeds: ['league', enc.encode(oracle.address), getU64Encoder().encode(id)] }))[0]

export const accountExists = async (a: Address) => (await rpc.getAccountInfo(a, { encoding: 'base64' }).send()).value !== null

export const ata = async (owner: Address, mint: Address) => (await findAssociatedTokenPda({ owner, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0]

// Devnet stand-in for SKR: a 6-decimal mint the oracle controls, so demo pots can be funded.
export async function createDemoMint() {
  const mint = await generateKeyPairSigner()
  const space = BigInt(getMintSize())
  const lamports = await rpc.getMinimumBalanceForRentExemption(space).send()
  await send([
    getCreateAccountInstruction({ payer: oracle, newAccount: mint, lamports, space, programAddress: TOKEN_PROGRAM_ADDRESS }),
    getInitializeMint2Instruction({ mint: mint.address, decimals: 6, mintAuthority: oracle.address }),
  ])
  return mint.address
}

export async function mintDemo(mint: Address, owner: Address, amount: bigint) {
  const dest = await ata(owner, mint)
  return send([
    getCreateAssociatedTokenIdempotentInstruction({ payer: oracle, owner, mint, ata: dest }),
    getMintToCheckedInstruction({ mint, token: dest, mintAuthority: oracle, amount, decimals: 6 }),
  ])
}

export async function createLeague(a: { id: bigint; mint: Address; entryFee: bigint; lockTs: number; endTs: number; disputeSecs: number; maxEntries: number; requireSgt: boolean }) {
  const league = await leaguePda(a.id)
  const ix = await getCreateLeagueInstructionAsync({
    authority: oracle, league, mint: a.mint,
    id: a.id, entryFee: a.entryFee, lockTs: BigInt(Math.floor(a.lockTs / 1000)), endTs: BigInt(Math.floor(a.endTs / 1000)),
    disputeSecs: BigInt(a.disputeSecs), maxEntries: a.maxEntries, requireSgt: a.requireSgt,
  })
  await send([ix])
  return league
}

export async function fundLeague(league: Address, amount: bigint) {
  const l = await fetchLeague(rpc, league)
  await mintDemo(l.data.mint, oracle.address, amount)
  return send([getFundInstruction({ funder: oracle, league, mint: l.data.mint, funderToken: await ata(oracle.address, l.data.mint), vault: l.data.vault, amount })])
}

// All entries of a league, read straight from chain: picks are what the player signed, not what the server says.
export async function entriesOf(league: Address) {
  const accounts = await rpc.getProgramAccounts(EKOR_PROGRAM_ADDRESS, {
    encoding: 'base64',
    filters: [{ dataSize: BigInt(getEntrySize()) }, { memcmp: { offset: 8n, bytes: league as string as Base58EncodedBytes, encoding: 'base58' } }],
  }).send()
  const dec = getEntryDecoder()
  return accounts.map((a: any) => {
    const e = dec.decode(Buffer.from(a.account.data[0], 'base64'))
    return { entry: a.pubkey as string, player: e.player as string, picks: e.picks.map(String), captain: e.captain, claimed: e.claimed }
  })
}

export async function pot(league: Address) {
  const l = await fetchLeague(rpc, league)
  const { value } = await rpc.getTokenAccountBalance(l.data.vault).send()
  return BigInt(value.amount)
}

export const settle = (league: Address, root: Uint8Array, hash: Uint8Array) =>
  send([getSettleInstruction({ authority: oracle, league, root, resultsHash: hash })])

// Gasless player transactions: the server is fee payer and signs first; the app adds the
// player's signature through Mobile Wallet Adapter and broadcasts.
async function sponsored(ixs: Instruction[]) {
  const { value: bh } = await rpc.getLatestBlockhash().send()
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(oracle, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  )
  const tx = await partiallySignTransaction([oracle.keyPair], compileTransaction(msg))
  return getBase64EncodedWireTransaction(tx)
}

export async function enterTx(league: Address, player: Address, picks: Address[], captain: number) {
  const l = await fetchLeague(rpc, league)
  const p = createNoopSigner(player)
  const ixs: Instruction[] = []
  let playerToken: Address | undefined
  if (l.data.entryFee > 0n) playerToken = await ata(player, l.data.mint)
  ixs.push(await getEnterInstructionAsync({
    payer: oracle, player: p, league, identity: player, mint: l.data.mint, vault: l.data.vault, playerToken, picks, captain,
  }))
  return sponsored(ixs)
}

export async function claimTx(league: Address, entry: Address, player: Address, amount: bigint, proof: Uint8Array[]) {
  const l = await fetchLeague(rpc, league)
  const playerToken = await ata(player, l.data.mint)
  return sponsored([
    getCreateAssociatedTokenIdempotentInstruction({ payer: oracle, owner: player, mint: l.data.mint, ata: playerToken }),
    getClaimInstruction({ player: createNoopSigner(player), league, entry, mint: l.data.mint, playerToken, vault: l.data.vault, amount, proof }),
  ])
}

export const leagueAccount = (league: Address) => fetchLeague(rpc, league)
export const entryAccount = (entry: Address) => fetchEntry(rpc, entry)
export const b58 = (b: Uint8Array) => getBase58Decoder().decode(b)
export { address }
