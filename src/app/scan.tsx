import { CameraView, useCameraPermissions } from 'expo-camera'
import { router } from 'expo-router'
import { useRef } from 'react'
import { Text, View } from 'react-native'
import { Btn } from '../components/ui'

// Invite QR codes carry ekor://league/<id>.
export default function Scan() {
  const [perm, ask] = useCameraPermissions()
  const done = useRef(false)

  if (!perm?.granted)
    return (
      <View className="flex-1 bg-[#0B0F0C] justify-center px-8">
        <Text className="text-[#F2F5F0] text-lg mb-6">Ekor perlu kamera untuk memindai QR undangan liga dari temanmu.</Text>
        <Btn label="Izinkan kamera" onPress={ask} />
      </View>
    )

  return (
    <View className="flex-1 bg-black">
      <CameraView
        style={{ flex: 1 }}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => {
          const id = /^ekor:\/\/league\/(\d+)$/.exec(data)?.[1]
          if (!id || done.current) return
          done.current = true
          router.replace(`/league/${id}`)
        }}
      />
      <Text className="absolute bottom-16 self-center text-white text-base bg-black/60 px-4 py-2 rounded-full">Arahkan ke QR undangan Ekor</Text>
    </View>
  )
}
