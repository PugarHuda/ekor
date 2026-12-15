import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { getTransactionDecoder, getTransactionEncoder, type Transaction } from '@solana/kit'
import { useMobileWallet, type AppIdentity } from '@wallet-ui/react-native-kit'
import { SeekerConnect } from '@solana-mobile/seeker-connect-react-native'

export const identity: AppIdentity = { name: 'Ekor', uri: 'https://github.com/PugarHuda/ekor', icon: 'favicon.png' }

// One wallet for the whole app, through Seeker Connect (Solana Mobile's SDK over Mobile Wallet Adapter): on a
// Seeker it goes straight to the device's own wallet, elsewhere to any MWA wallet, the Fake Wallet included, as in
// Solana Mobile's expo-kit-minimal template. Plain MWA (wallet-ui) remains the fallback when no wallet answers.
// Screens only see `account`, `connect`, `signMessages` and `signTransaction`.
const CHAIN = 'solana:devnet'
type Seeker = { address: string } | null
const Ctx = createContext<{ seekerReady: boolean; seeker: Seeker; setSeeker: (s: Seeker) => void }>({ seekerReady: false, seeker: null, setSeeker: () => {} })

export function SeekerWalletProvider({ children }: { children: ReactNode }) {
  const [seekerReady, setReady] = useState(false)
  const [seeker, setSeeker] = useState<Seeker>(null)
  useEffect(() => {
    void (async () => {
      try {
        await SeekerConnect.configure({ identity: { name: identity.name ?? 'Ekor', uri: 'https://ekor-api.vercel.app', icon: 'ekor-icon.png' }, chain: CHAIN })
        if ((await SeekerConnect.walletAvailability()) === 'none') return
        setReady(true)
        const auth = await SeekerConnect.restore()
        if (auth?.chain === CHAIN && auth.accounts[0]) setSeeker({ address: auth.accounts[0].address })
      } catch {
        // No Seeker Connect on this device: Mobile Wallet Adapter it is.
      }
    })()
  }, [])
  return <Ctx.Provider value={{ seekerReady, seeker, setSeeker }}>{children}</Ctx.Provider>
}

export function useWallet() {
  const mwa = useMobileWallet()
  const { seekerReady, seeker, setSeeker } = useContext(Ctx)
  const onSeeker = seekerReady
  return {
    onSeeker,
    client: mwa.client,
    account: onSeeker ? seeker : mwa.account,
    connect: async (): Promise<{ address: string }> => {
      if (!onSeeker) return mwa.connect()
      const auth = await SeekerConnect.connect()
      const s = { address: auth.accounts[0].address }
      setSeeker(s)
      return s
    },
    disconnect: async () => {
      if (onSeeker) {
        await SeekerConnect.disconnect()
        setSeeker(null)
      } else await mwa.disconnect()
    },
    signMessages: async (message: Uint8Array): Promise<Uint8Array> =>
      onSeeker && seeker ? (await SeekerConnect.signMessages([seeker.address], [message]))[0] : mwa.signMessages(message),
    signTransaction: async (tx: Transaction): Promise<Transaction> => {
      if (!(onSeeker && seeker)) return mwa.signTransaction(tx)
      const [signed] = await SeekerConnect.signTransactions([new Uint8Array(getTransactionEncoder().encode(tx))])
      return getTransactionDecoder().decode(signed)
    },
  }
}
