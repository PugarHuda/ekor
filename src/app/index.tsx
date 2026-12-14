import { useMutation, useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { api, short, skr, type League } from '../lib/api'
import { Attribution, Btn, Err } from '../components/ui'

const STATUS: Record<League['status'], { label: string; cls: string }> = {
  open: { label: 'Draft dibuka', cls: 'text-[#B6F36B]' },
  live: { label: '● LIVE', cls: 'text-[#FF6B6B]' },
  ended: { label: 'Menghitung hasil', cls: 'text-[#F5C451]' },
  settled: { label: 'Selesai', cls: 'text-[#8A968D]' },
}

function countdown(ts: number) {
  const m = Math.max(0, Math.round((ts - Date.now()) / 60_000))
  return m >= 1440 ? `${Math.floor(m / 1440)}h ${Math.floor((m % 1440) / 60)}j` : m >= 60 ? `${Math.floor(m / 60)}j ${m % 60}m` : `${m}m`
}

function LeagueRow({ l }: { l: League }) {
  const s = STATUS[l.status]
  const when = l.status === 'open' ? `Terkunci dalam ${countdown(l.lockTs)}` : l.status === 'live' ? `Berakhir dalam ${countdown(l.endTs)}` : ''
  return (
    <Pressable
      onPress={() => router.push(`/league/${l.id}`)}
      className="bg-[#141A16] rounded-3xl p-5 mb-3 border border-[#222B25] active:opacity-80"
      accessibilityRole="button"
    >
      <View className="flex-row justify-between items-center mb-2">
        <Text className={`text-xs font-bold tracking-wider ${s.cls}`}>{s.label}</Text>
        <Text className="text-xs text-[#8A968D]">{l.entries} pemain</Text>
      </View>
      <Text className="text-xl font-extrabold text-[#F2F5F0]">{l.name}</Text>
      <View className="flex-row justify-between mt-2">
        <Text className="text-sm text-[#8A968D]">{when}</Text>
        <Text className="text-sm text-[#8A968D]">
          {l.entryFee === '0' ? 'Gratis' : `Tiket ${skr(l.entryFee)} SKR`}
          {l.requireSgt ? ' · Khusus Seeker' : ''}
        </Text>
      </View>
    </Pressable>
  )
}

export default function Home() {
  const insets = useSafeAreaInsets()
  const { account, connect, disconnect } = useMobileWallet()
  const leagues = useQuery({ queryKey: ['leagues'], queryFn: api.leagues, refetchInterval: 30_000 })
  const sgt = useQuery({ queryKey: ['sgt', account?.address], queryFn: () => api.sgt(account!.address), enabled: !!account })
  const wallet = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn() })

  return (
    <ScrollView
      className="flex-1 bg-[#0B0F0C]"
      contentContainerStyle={{ paddingTop: insets.top + 24, paddingBottom: insets.bottom + 16, paddingHorizontal: 20 }}
      refreshControl={<RefreshControl refreshing={leagues.isRefetching} onRefresh={() => void leagues.refetch()} tintColor="#B6F36B" />}
    >
      <Text className="text-5xl font-black text-[#B6F36B] tracking-tight">ekor</Text>
      <Text className="text-base text-[#8A968D] mt-1 mb-6">Draft 5 token long-tail Solana. Bertahan seminggu. Menangkan pot.</Text>

      <View className="bg-[#141A16] rounded-3xl p-5 mb-6 border border-[#222B25]">
        {account ? (
          <View className="flex-row items-center justify-between">
            <View>
              <Text className="text-xs text-[#8A968D]">Dompet terhubung</Text>
              <Text className="text-lg font-bold text-[#F2F5F0]">{short(account.address)}</Text>
              <Text className={`text-xs mt-1 ${sgt.data?.sgt ? 'text-[#B6F36B]' : 'text-[#8A968D]'}`}>
                {sgt.isLoading ? 'Memeriksa Seeker Genesis Token…' : sgt.data?.sgt ? '✓ Seeker Genesis Token terverifikasi' : 'Tanpa Seeker Genesis Token'}
              </Text>
            </View>
            <Pressable onPress={() => wallet.mutate(disconnect)} hitSlop={12} accessibilityRole="button">
              <Text className="text-sm text-[#8A968D]">Putuskan</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <Text className="text-[#F2F5F0] text-base mb-4">Hubungkan dompet Seeker-mu untuk ikut liga. Biaya jaringan ditanggung Ekor.</Text>
            <Btn label="Hubungkan dompet" onPress={() => wallet.mutate(connect)} busy={wallet.isPending} />
          </>
        )}
        <Err e={wallet.error} />
      </View>

      <View className="flex-row justify-between items-center mb-3">
        <Text className="text-lg font-bold text-[#F2F5F0]">Liga</Text>
        <Pressable onPress={() => router.push('/scan')} hitSlop={12} accessibilityRole="button">
          <Text className="text-sm font-semibold text-[#B6F36B]">Pindai QR undangan</Text>
        </Pressable>
      </View>
      {leagues.data?.map((l) => <LeagueRow key={l.id} l={l} />)}
      {leagues.data?.length === 0 ? <Text className="text-[#8A968D]">Belum ada liga. Tarik untuk memuat ulang.</Text> : null}
      {leagues.isLoading ? <Text className="text-[#8A968D]">Memuat liga…</Text> : null}
      <Err e={leagues.error} />
      <Attribution />
    </ScrollView>
  )
}
