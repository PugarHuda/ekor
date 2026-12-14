import { useMutation, useQuery } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, RefreshControl, ScrollView, Share, Text, View } from 'react-native'
import QRCode from 'react-native-qrcode-svg'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { api, short, skr, type Row } from '../../lib/api'
import { useSponsoredTx } from '../../lib/use-sponsored-tx'
import { Draft } from '../../components/draft'
import { Attribution, Btn, Err } from '../../components/ui'

function BoardRow({ r, rank, me }: { r: Row; rank: number; me: boolean }) {
  const [open, setOpen] = useState(me)
  return (
    <Pressable
      onPress={() => setOpen(!open)}
      className={`rounded-2xl p-4 mb-2 border ${me ? 'bg-[#1A2614] border-[#B6F36B]' : 'bg-[#141A16] border-[#222B25]'}`}
    >
      <View className="flex-row items-center">
        <Text className="w-10 text-lg font-black text-[#8A968D]">{rank}</Text>
        <Text className="flex-1 text-base font-semibold text-[#F2F5F0]">{me ? 'Kamu' : short(r.player)}</Text>
        <Text className={`text-lg font-black ${r.score >= 0 ? 'text-[#F2F5F0]' : 'text-[#FF6B6B]'}`}>{r.score.toFixed(1)}</Text>
      </View>
      {r.invalid ? <Text className="text-xs text-[#FF6B6B] mt-1">Tim tidak sah: {r.invalid}</Text> : null}
      {open && r.tokens.length ? (
        <View className="mt-3 gap-1">
          {r.tokens.map((t, i) => (
            <View key={t.token} className="flex-row justify-between">
              <Text className="text-sm text-[#8A968D]">
                {t.symbol}
                {i === r.captain ? ' (K)' : ''}
              </Text>
              <Text className={`text-sm font-semibold ${t.total >= 0 ? 'text-[#B6F36B]' : 'text-[#FF6B6B]'}`}>{t.total.toFixed(1)}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </Pressable>
  )
}

export default function LeagueScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id)
  const insets = useSafeAreaInsets()
  const { account } = useMobileWallet()
  const send = useSponsoredTx()
  const [showQr, setShowQr] = useState(false)
  const league = useQuery({ queryKey: ['league', id], queryFn: () => api.league(id), refetchInterval: 60_000 })
  const board = useQuery({ queryKey: ['board', id], queryFn: () => api.board(id), refetchInterval: 60_000 })
  const status = league.data?.status
  const results = useQuery({ queryKey: ['results', id], queryFn: () => api.results(id), enabled: status === 'settled' })

  const rows = board.data?.rows ?? []
  const mine = rows.findIndex((r) => r.player === account?.address)
  const myWin = results.data?.winners.find((w) => w.entry === rows[mine]?.entry)

  const claim = useMutation({
    mutationFn: async () => {
      const { tx } = await api.claimTx(id, { entry: rows[mine].entry, player: account!.address })
      return send(tx)
    },
  })

  const l = league.data
  const reload = () => Promise.all([league.refetch(), board.refetch()])
  return (
    <ScrollView
      className="flex-1 bg-[#0B0F0C]"
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16, paddingHorizontal: 20 }}
      refreshControl={<RefreshControl refreshing={board.isRefetching} onRefresh={() => void reload()} tintColor="#B6F36B" />}
    >
      <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={12} className="mb-4" accessibilityRole="button">
        <Text className="text-[#8A968D]">← Liga</Text>
      </Pressable>
      {!l ? (
        <>
          <Text className="text-[#8A968D]">Memuat…</Text>
          <Err e={league.error} />
        </>
      ) : (
        <>
          <Text className="text-3xl font-black text-[#F2F5F0]">{l.name}</Text>
          <View className="flex-row gap-6 mt-3 mb-5">
            <View>
              <Text className="text-xs text-[#8A968D]">Pot</Text>
              <Text className="text-lg font-bold text-[#B6F36B]">{skr(l.pot)} SKR</Text>
            </View>
            <View>
              <Text className="text-xs text-[#8A968D]">Pemain</Text>
              <Text className="text-lg font-bold text-[#F2F5F0]">{rows.length}</Text>
            </View>
            <View>
              <Text className="text-xs text-[#8A968D]">Hadiah</Text>
              <Text className="text-lg font-bold text-[#F2F5F0]">60/30/10</Text>
            </View>
          </View>

          <View className="flex-row gap-3 mb-6">
            <View className="flex-1">
              <Btn kind="ghost" label={showQr ? 'Sembunyikan QR' : 'Undang via QR'} onPress={() => setShowQr(!showQr)} />
            </View>
            <View className="flex-1">
              <Btn kind="ghost" label="Bagikan" onPress={() => Share.share({ message: `Gabung liga Ekor "${l.name}": ekor://league/${l.id}` })} />
            </View>
          </View>
          {showQr ? (
            <View className="items-center bg-white rounded-3xl p-6 mb-6 self-center">
              <QRCode value={`ekor://league/${l.id}`} size={200} />
            </View>
          ) : null}

          {status === 'open' && mine < 0 ? (
            <Draft league={l} onEntered={reload} />
          ) : (
            <>
              {status === 'open' ? (
                <Text className="text-[#B6F36B] mb-4">Timmu terkunci. Skor mulai dihitung saat liga terkunci.</Text>
              ) : null}
              {status === 'settled' && mine >= 0 ? (
                <View className="bg-[#141A16] rounded-3xl p-5 mb-5 border border-[#B6F36B]">
                  <Text className="text-sm text-[#8A968D]">Kamu finis</Text>
                  <Text className="text-4xl font-black text-[#F2F5F0]">#{mine + 1}</Text>
                  {myWin ? (
                    <>
                      <Text className="text-lg text-[#B6F36B] font-bold mt-1 mb-4">{skr(myWin.amount)} SKR untukmu</Text>
                      <Btn label={claim.isSuccess ? 'Hadiah sudah diklaim' : 'Klaim hadiah'} onPress={() => claim.mutate()} busy={claim.isPending} disabled={claim.isSuccess} />
                      <Text className="text-xs text-[#59635B] mt-2">Dibayar langsung oleh program Ekor setelah masa sanggah. Bukti merkle diverifikasi onchain.</Text>
                      <Err e={claim.error} />
                    </>
                  ) : (
                    <Text className="text-sm text-[#8A968D] mt-1">Belum masuk 3 besar. Liga berikutnya!</Text>
                  )}
                </View>
              ) : null}
              <Text className="text-lg font-bold text-[#F2F5F0] mb-3">{status === 'open' ? 'Peserta' : 'Klasemen'}</Text>
              {rows.map((r, i) => <BoardRow key={r.entry} r={r} rank={i + 1} me={i === mine} />)}
              {!rows.length ? <Text className="text-[#8A968D]">Belum ada peserta.</Text> : null}
              <Err e={board.error} />
            </>
          )}
        </>
      )}
      <Attribution />
    </ScrollView>
  )
}
