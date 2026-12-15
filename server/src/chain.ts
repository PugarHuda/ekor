import { readFileSync } from 'node:fs'
import {
  address, appendTransactionMessageInstructions, compileTransaction, createKeyPairSignerFromBytes, createNoopSigner, createSolanaRpc,
  createTransactionMessage, generateKeyPairSigner, getAddressEncoder, getBase58Decoder, getBase64EncodedWireTransaction,
  getProgramDerivedAddress, getSignatureFromTransaction, getU64Encoder, partiallySignTransaction, pipe,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
  type Address, type Base58EncodedBytes, type Instruction, AccountRole, getI64Encoder, type TransactionSigner,
} from '@solana/kit'
import { getCreateAccountInstruction } from '@solana-program/system'
import {
  TOKEN_PROGRAM_ADDRESS, findAssociatedTokenPda, getCreateAssociatedTokenIdempotentInstruction, getInitializeMint2Instruction,
  getMintSize, getMintToCheckedInstruction, getTransferCheckedInstruction,
} from '@solana-program/token'
import {
  EKOR_PROGRAM_ADDRESS, fetchEntry, fetchLeague, fetchMaybeChallenge, findChallengePda, findEntryPda, getBenchDecoder, getBenchSize,
  getOpenChallengeInstructionAsync, getClaimInstructionAsync, getCreateLeagueInstructionAsync, getEntryDecoder, getEntrySize,
  getEnterInstructionAsync, getExpireChallengeInstruction, getFundInstruction, getResolveChallengeInstruction, getSetBenchInstructionAsync,
  getSettleInstructionAsync, getTakeRakeInstructionAsync, findRakePda, getAttestInstruction, getSetVerifiersInstructionAsync, getSwapPickInstructionAsync, fetchMaybeVerifiers, findVerifiersPda,
} from '../../anchor/src/client/js/generated/index.ts'

export const rpc = createSolanaRpc(process.env.RPC_URL ?? 'https://api.devnet.solana.com')
const enc = getAddressEncoder()

const keyBytes = () => {
  const raw = process.env.ORACLE_KEYPAIR ?? readFileSync(new URL('../../keys/oracle.json', import.meta.url), 'utf8')
  return Uint8Array.from(JSON.parse(raw))
}
export const oracle = await createKeyPairSignerFromBytes(keyBytes())

const send = (ixs: Instruction[]) => sendAs(oracle, ixs)

// Signs with `payer` (and any signers in the instructions), sends, and waits for confirmation.
export async function sendAs(payer: TransactionSigner, ixs: Instruction[]) {
  const { value: bh } = await rpc.getLatestBlockhash().send()
  const tx = await pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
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

export const settle = async (league: Address, root: Uint8Array, hash: Uint8Array) =>
  send([await getSettleInstructionAsync({ authority: oracle, league, root, resultsHash: hash })])

// Ekor's 5% of a paid league's entry fees (RAKE_BPS in the program), taken once after settle. `pending` is what
// is still to be taken, so the posted payouts leave room for it.
export const RAKE_BPS = 500n
export async function rakeOf(league: Address) {
  const l = await fetchLeague(rpc, league)
  const [rake] = await findRakePda({ league })
  const taken = await accountExists(rake)
  const amount = (BigInt(l.data.entries) * l.data.entryFee * RAKE_BPS) / 10_000n
  return { amount, pending: taken ? 0n : amount, taken }
}
export async function takeRake(league: Address) {
  const r = await rakeOf(league)
  if (r.taken || !r.amount) return null
  const l = await fetchLeague(rpc, league)
  const treasury = await ata(oracle.address, l.data.mint)
  return send([
    getCreateAssociatedTokenIdempotentInstruction({ payer: oracle, owner: oracle.address, mint: l.data.mint, ata: treasury }),
    await getTakeRakeInstructionAsync({ authority: oracle, league, mint: l.data.mint, vault: l.data.vault, treasury }),
  ])
}

// Ekor Pro: the player pays `amount` of the demo SKR mint to Ekor's treasury, sponsored like every other tx.
export async function proTx(player: Address, mint: Address, amount: bigint) {
  const from = await ata(player, mint)
  const treasury = await ata(oracle.address, mint)
  return sponsored([
    getCreateAssociatedTokenIdempotentInstruction({ payer: oracle, owner: oracle.address, mint, ata: treasury }),
    getTransferCheckedInstruction({ source: from, mint, destination: treasury, authority: createNoopSigner(player), amount, decimals: 6 }),
  ])
}
// The confirmed transaction moved at least `amount` from the player to the treasury.
export async function paidPro(sig: string, player: Address, mint: Address, amount: bigint) {
  const tx: any = await rpc.getTransaction(sig as any, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' } as any).send()
  if (!tx || tx.meta?.err) return false
  const treasury = await ata(oracle.address, mint)
  return tx.transaction.message.instructions.some((ix: any) => ix.parsed?.type === 'transferChecked' && ix.parsed.info.destination === treasury
    && ix.parsed.info.authority === player && ix.parsed.info.mint === mint && BigInt(ix.parsed.info.tokenAmount.amount) >= amount)
}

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

// Bench picks of a league's entries (entry -> token). Bench accounts start with the league, like entries.
export async function benchesOf(league: Address) {
  const accounts = await rpc.getProgramAccounts(EKOR_PROGRAM_ADDRESS, {
    encoding: 'base64',
    filters: [{ dataSize: BigInt(getBenchSize()) }, { memcmp: { offset: 8n, bytes: league as string as Base58EncodedBytes, encoding: 'base58' } }],
  }).send()
  const dec = getBenchDecoder()
  return new Map(accounts.map((a: any) => {
    const b = dec.decode(Buffer.from(a.account.data[0], 'base64'))
    return [b.entry as string, b.token as string]
  }))
}

export async function enterTx(league: Address, player: Address, picks: Address[], captain: number, bench?: Address) {
  const l = await fetchLeague(rpc, league)
  const p = createNoopSigner(player)
  const ixs: Instruction[] = []
  let playerToken: Address | undefined
  if (l.data.entryFee > 0n) playerToken = await ata(player, l.data.mint)
  ixs.push(await getEnterInstructionAsync({
    payer: oracle, player: p, league, identity: player, mint: l.data.mint, vault: l.data.vault, playerToken, picks, captain,
  }))
  if (bench) {
    const [entry] = await findEntryPda({ league, identity: player })
    ixs.push(await getSetBenchInstructionAsync({ payer: oracle, player: p, league, entry, token: bench }))
  }
  return sponsored(ixs)
}

export async function claimTx(league: Address, entry: Address, player: Address, amount: bigint, proof: Uint8Array[]) {
  const l = await fetchLeague(rpc, league)
  const playerToken = await ata(player, l.data.mint)
  return sponsored([
    getCreateAssociatedTokenIdempotentInstruction({ payer: oracle, owner: player, mint: l.data.mint, ata: playerToken }),
    withAttestations(await getClaimInstructionAsync({ player: createNoopSigner(player), league, entry, mint: l.data.mint, playerToken, vault: l.data.vault, verifiers: (await findVerifiersPda({ authority: l.data.authority }))[0], amount, proof }), await attestationsOf(league)),
  ])
}

// Challenges: a player disputes posted results with a bond; the oracle answers within RESOLVE_SECS.
export async function challengeOf(league: Address) {
  const [pda] = await findChallengePda({ league })
  const c = await fetchMaybeChallenge(rpc, pda)
  return c.exists ? { challenger: c.data.challenger as string, bond: c.data.bond.toString(), openedAt: Number(c.data.openedAt) * 1000, resolved: c.data.resolved } : null
}

export async function challengeTx(league: Address, challenger: Address, reasonHash: Uint8Array) {
  const l = await fetchLeague(rpc, league)
  return sponsored([
    await getOpenChallengeInstructionAsync({
      payer: oracle, challenger: createNoopSigner(challenger), league, mint: l.data.mint, challengerToken: await ata(challenger, l.data.mint), vault: l.data.vault, reasonHash,
    }),
  ])
}

export async function resolveChallenge(league: Address, upheld: boolean, root: Uint8Array, hash: Uint8Array) {
  const l = await fetchLeague(rpc, league)
  const [challenge] = await findChallengePda({ league })
  const c = await fetchMaybeChallenge(rpc, challenge)
  if (!c.exists) throw new Error('no open challenge')
  const challengerToken = await ata(c.data.challenger, l.data.mint)
  return send([
    getCreateAssociatedTokenIdempotentInstruction({ payer: oracle, owner: c.data.challenger, mint: l.data.mint, ata: challengerToken }), // in case they closed it
    getResolveChallengeInstruction({ authority: oracle, league, challenge, mint: l.data.mint, challengerToken, vault: l.data.vault, upheld, root, resultsHash: hash }),
  ])
}

export async function expireChallenge(league: Address) {
  const l = await fetchLeague(rpc, league)
  const [challenge] = await findChallengePda({ league })
  const c = await fetchMaybeChallenge(rpc, challenge)
  if (!c.exists) throw new Error('no open challenge')
  const challengerToken = await ata(c.data.challenger, l.data.mint)
  return send([
    getCreateAssociatedTokenIdempotentInstruction({ payer: oracle, owner: c.data.challenger, mint: l.data.mint, ata: challengerToken }),
    getExpireChallengeInstruction({ league, challenge, rentTo: oracle.address, mint: l.data.mint, challengerToken, vault: l.data.vault }),
  ])
}

// Verifiers: independent keys that must attest to a posted root before prizes pay (threshold of them).
export const verifiersOf = async () => {
  const v = await fetchMaybeVerifiers(rpc, (await findVerifiersPda({ authority: oracle.address }))[0])
  return v.exists ? { keys: v.data.keys.map(String), threshold: v.data.threshold, since: Number(v.data.since) * 1000 } : null
}
export const setVerifiers = async (keys: Address[], threshold: number) => send([await getSetVerifiersInstructionAsync({ authority: oracle, keys, threshold })])

// The attestation PDA: one per league, verifier, root and settlement (settled_at, little-endian i64).
export const attestationPda = async (league: Address, verifier: Address, root: Uint8Array, settledAt: bigint) =>
  (await getProgramDerivedAddress({ programAddress: EKOR_PROGRAM_ADDRESS, seeds: ['attest', enc.encode(league), enc.encode(verifier), root, getI64Encoder().encode(settledAt)] }))[0]

// Every verifier's attestation PDA for the league's current settlement; the program skips ones that don't exist.
async function attestationsOf(league: Address) {
  const v = await verifiersOf()
  if (!v) return []
  const l = await fetchLeague(rpc, league)
  return Promise.all(v.keys.map((k) => attestationPda(league, address(k), new Uint8Array(l.data.root), l.data.settledAt)))
}
const withAttestations = (ix: Instruction, extra: Address[]): Instruction => ({ ...ix, accounts: [...(ix.accounts ?? []), ...extra.map((a) => ({ address: a, role: AccountRole.READONLY }))] })

// A verifier attests that the league's posted root is right. `by` pays for the attestation account.
export async function attest(league: Address, by: TransactionSigner = oracle) {
  const l = await fetchLeague(rpc, league)
  const root = new Uint8Array(l.data.root)
  const attestation = await attestationPda(league, by.address, root, l.data.settledAt)
  if (await accountExists(attestation)) return null
  const [verifiers] = await findVerifiersPda({ authority: l.data.authority })
  return sendAs(by, [getAttestInstruction({ verifier: by, league, verifiers, attestation, root })])
}

export const swapTx = async (league: Address, entry: Address, player: Address, index: number, token: Address) =>
  sponsored([await getSwapPickInstructionAsync({ player: createNoopSigner(player), league, entry, index, token })])

export const leagueAccount = (league: Address) => fetchLeague(rpc, league)
export const entryAccount = (entry: Address) => fetchEntry(rpc, entry)
export const b58 = (b: Uint8Array) => getBase58Decoder().decode(b)
export { address }
