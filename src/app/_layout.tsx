import '../global.css'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as Notifications from 'expo-notifications'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { AppIdentity, createSolanaDevnet, MobileWalletProvider } from '@wallet-ui/react-native-kit'

export const identity: AppIdentity = { name: 'Ekor', uri: 'https://github.com/PugarHuda/ekor', icon: 'favicon.png' }
const devnet = createSolanaDevnet()
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } })

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
})

export default function Layout() {
  return (
    <QueryClientProvider client={queryClient}>
      <MobileWalletProvider cluster={devnet} identity={identity}>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#0B0F0C' }, animation: 'slide_from_right' }} />
      </MobileWalletProvider>
    </QueryClientProvider>
  )
}
