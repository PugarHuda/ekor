import '../global.css'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as Notifications from 'expo-notifications'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { createSolanaDevnet, MobileWalletProvider } from '@wallet-ui/react-native-kit'
import { identity, SeekerWalletProvider } from '../lib/wallet'
import { LangProvider } from '../lib/i18n'

const devnet = createSolanaDevnet()
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } })

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
})

export default function Layout() {
  return (
    <QueryClientProvider client={queryClient}>
      <MobileWalletProvider cluster={devnet} identity={identity}>
        <SeekerWalletProvider>
        <LangProvider>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#0F3D2E' }, animation: 'slide_from_right' }} />
        </LangProvider>
        </SeekerWalletProvider>
      </MobileWalletProvider>
    </QueryClientProvider>
  )
}
