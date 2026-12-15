// Badges as 1-of-1 Token-2022 NFTs with onchain metadata (metadata pointer + token metadata extensions),
// minted by the oracle to a player's wallet when a league settles. The mint authority is dropped after the
// single token is minted, so a badge can't be copied. Metadata JSON and image are served by the API.
import { generateKeyPairSigner, some, type Address } from '@solana/kit'
import { getCreateAccountInstruction } from '@solana-program/system'
import {
  AuthorityType, TOKEN_2022_PROGRAM_ADDRESS, extension, findAssociatedTokenPda, getCreateAssociatedTokenIdempotentInstruction,
  getInitializeMetadataPointerInstruction, getInitializeMintInstruction, getInitializeTokenMetadataInstruction, getMintSize,
  getMintToCheckedInstruction, getSetAuthorityInstruction,
} from '@solana-program/token-2022'
import { oracle, rpc, sendAs } from './chain.ts'

export type BadgeKind = 'winner' | 'podium' | 'index'
export const BADGE: Record<BadgeKind, { title: string; line: string }> = {
  winner: { title: 'Winner', line: 'Finished first' },
  podium: { title: 'Podium', line: 'Finished in the top three' },
  index: { title: 'Beat the Index', line: 'Scored more than the Ekor Index' },
}

export async function mintBadge(owner: Address, name: string, uri: string) {
  const mint = await generateKeyPairSigner()
  const pointer = extension('MetadataPointer', { authority: some(oracle.address), metadataAddress: some(mint.address) })
  const meta = extension('TokenMetadata', { updateAuthority: some(oracle.address), mint: mint.address, name, symbol: 'EKOR', uri, additionalMetadata: new Map() })
  const space = BigInt(getMintSize([pointer]))
  // Rent for the full size up front: initializing the metadata grows the account in place.
  const lamports = await rpc.getMinimumBalanceForRentExemption(BigInt(getMintSize([pointer, meta]))).send()
  const [ata] = await findAssociatedTokenPda({ owner, mint: mint.address, tokenProgram: TOKEN_2022_PROGRAM_ADDRESS })
  await sendAs(oracle, [
    getCreateAccountInstruction({ payer: oracle, newAccount: mint, lamports, space, programAddress: TOKEN_2022_PROGRAM_ADDRESS }),
    getInitializeMetadataPointerInstruction({ mint: mint.address, authority: oracle.address, metadataAddress: mint.address }),
    getInitializeMintInstruction({ mint: mint.address, decimals: 0, mintAuthority: oracle.address }),
    getInitializeTokenMetadataInstruction({ metadata: mint.address, updateAuthority: oracle.address, mint: mint.address, mintAuthority: oracle, name, symbol: 'EKOR', uri }),
    getCreateAssociatedTokenIdempotentInstruction({ payer: oracle, ata, owner, mint: mint.address, tokenProgram: TOKEN_2022_PROGRAM_ADDRESS }),
    getMintToCheckedInstruction({ mint: mint.address, token: ata, mintAuthority: oracle, amount: 1n, decimals: 0 }),
    getSetAuthorityInstruction({ owned: mint.address, owner: oracle, authorityType: AuthorityType.MintTokens, newAuthority: null }),
  ])
  return mint.address
}
