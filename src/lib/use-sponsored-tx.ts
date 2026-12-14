import { getBase64Decoder, getBase64Encoder, getSignatureFromTransaction, getTransactionDecoder, getTransactionEncoder } from '@solana/kit'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { AppState } from 'react-native'

// The server builds the transaction and signs it as fee payer, so players need no SOL.
// The wallet adds the player's signature over Mobile Wallet Adapter; the app broadcasts.
export function useSponsoredTx() {
  const { signTransaction, client } = useMobileWallet()

  return async (base64: string) => {
    const tx = getTransactionDecoder().decode(getBase64Encoder().encode(base64))
    const signed = await signTransaction(tx)
    // Android cuts network access while the wallet is in front: wait until Ekor is back.
    if (AppState.currentState !== 'active') {
      await new Promise<void>((resolve) => {
        const sub = AppState.addEventListener('change', (s) => {
          if (s === 'active') {
            sub.remove()
            resolve()
          }
        })
      })
    }
    const wire = getBase64Decoder().decode(getTransactionEncoder().encode(signed)) as any
    const sig = await client.rpc.sendTransaction(wire, { encoding: 'base64', preflightCommitment: 'confirmed' }).send()
    for (let i = 0; i < 40; i++) {
      const { value } = await client.rpc.getSignatureStatuses([sig]).send()
      const s = value[0]
      if (s?.err) throw new Error('Transaction failed onchain')
      if (s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized') return sig
      await new Promise((r) => setTimeout(r, 1500))
    }
    return getSignatureFromTransaction(signed)
  }
}
