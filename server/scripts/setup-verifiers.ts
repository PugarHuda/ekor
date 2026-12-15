// One-time: register the oracle's verifier set (2 of 3: oracle, CI verifier, offline admin) and fund the CI
// verifier with devnet SOL for its attestations. usage (from server/): node --env-file=.env scripts/setup-verifiers.mjs
import { readFileSync } from 'node:fs'
import { address, createKeyPairSignerFromBytes, lamports } from '@solana/kit'
import { getTransferSolInstruction } from '@solana-program/system'
import * as chain from '../src/chain.ts'

const key = async (f: string) => (await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(new URL(`../../keys/${f}`, import.meta.url), 'utf8'))))).address
const ci = await key('verifier-ci.json'), admin = await key('verifier-admin.json')
if (!(await chain.verifiersOf())) await chain.setVerifiers([chain.oracle.address, ci, admin], 2)
console.log('verifiers', await chain.verifiersOf())
await chain.sendAs(chain.oracle, [getTransferSolInstruction({ source: chain.oracle, destination: address(ci), amount: lamports(300_000_000n) })])
console.log('funded CI verifier', ci)
