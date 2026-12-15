import { CameraView, useCameraPermissions } from 'expo-camera'
import { router } from 'expo-router'
import { useRef } from 'react'
import { Text, View } from 'react-native'
import { Btn } from '../components/ui'

// Two kinds of QR: an Ekor invite (ekor://league/<id>) or any Solana token, as a bare mint address or a
// solana: payment link with an spl-token. A token opens its safety card.
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
export function route(data: string): `/league/${string}` | `/token/${string}` | null {
  const league = /^ekor:\/\/league\/(\d+)(\?k=[\w-]+)?$/.exec(data)
  if (league) return `/league/${league[1]}${league[2] ?? ''}`
  const s = data.trim()
  if (BASE58.test(s)) return `/token/${s}`
  if (s.startsWith('solana:')) {
    const u = new URL(s.replace('solana:', 'solana://x/'))
    const mint = u.searchParams.get('spl-token') ?? u.pathname.slice(1)
    if (BASE58.test(mint)) return `/token/${mint}`
  }
  return null
}

export default function Scan() {
  const [perm, ask] = useCameraPermissions()
  const done = useRef(false)

  if (!perm?.granted)
    return (
      <View className="flex-1 bg-[#0F3D2E] justify-center px-8">
        <Text className="text-[#F1EEDF] text-lg mb-6">Ekor uses the camera to scan a friend's league invite, or any Solana token's QR code to check it before you buy or draft.</Text>
        <Btn label="Allow camera" onPress={ask} />
      </View>
    )

  return (
    <View className="flex-1 bg-black">
      <CameraView
        style={{ flex: 1 }}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => {
          if (done.current) return
          const to = route(data)
          if (!to) return
          done.current = true
          router.replace(to)
        }}
      />
      <Text className="absolute bottom-16 self-center text-white text-base bg-black/60 px-4 py-2 rounded-full">Point at an Ekor invite or a token QR</Text>
    </View>
  )
}
