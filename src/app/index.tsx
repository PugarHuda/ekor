import { useMutation, useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { Linking, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useWallet } from '../lib/wallet'
import { useLang } from '../lib/i18n'
import { SeekerConnectButton } from '@solana-mobile/seeker-connect-react-native'
import { actionMessage, api, countdown, FORMAT, short, skr, type League } from '../lib/api'
import { getMine } from '../lib/store'
import { useSponsoredTx } from '../lib/use-sponsored-tx'
import { getBase64Decoder } from '@solana/kit'
import { useEffect } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { SEEN_HOW } from './how'
import { Btn, C, Err, Sink, T, Tote, Turf } from '../components/ui'

const STATUS: Record<League['status'], string> = { open: 'Draft open', live: 'Running now', ended: 'Settling', settled: 'Settled' }
const players = (n: number) => `${n} ${n === 1 ? 'player' : 'players'}`
const timing = (l: League) => (l.status === 'open' ? `Locks in ${countdown(l.lockTs)}` : l.status === 'live' ? `Ends in ${countdown(l.endTs)}` : STATUS[l.status])

// The league you can still draft into is printed as a yellow ticket; everything else stays quiet on the turf.
function Ticket({ l }: { l: League }) {
  const ink = { color: C.deep }
  return (
    <Sink
      onPress={() => router.push(`/league/${l.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${l.name}, ${STATUS[l.status]}, ${players(l.entries)}`}
      style={{ backgroundColor: C.silk, borderRadius: 10, padding: 20, marginBottom: 14, shadowColor: C.silk, shadowOpacity: 0.5, shadowRadius: 18, elevation: 10 }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <T f="bold" style={[ink, { fontSize: 15 }]}>{STATUS[l.status]}</T>
        <T f="bold" style={[ink, { fontSize: 15 }]}>{l.entryFee === '0' ? 'Free entry, devnet' : `Entry ${skr(l.entryFee)} devnet SKR`}</T>
      </View>
      <T raw f="black" style={[ink, { fontSize: 44, lineHeight: 48, marginTop: 6 }]}>{l.name}</T>
      <T f="semi" style={[ink, { fontSize: 17, marginTop: 2 }]}>
        The top three split the pot 60/30/10{l.requireSgt ? '. Seeker owners only, one entry per Seeker' : ''}
      </T>
      {l.sponsor ? <T f="bold" style={[ink, { fontSize: 15, marginTop: 4 }]}>Pot presented by {l.sponsor}</T> : null}
      <View style={{ height: 1.5, backgroundColor: 'rgba(10,44,33,0.25)', marginVertical: 14 }} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View>
          <T f="semi" style={[ink, { fontSize: 14 }]}>{l.status === 'open' ? 'Draft closes in' : l.status === 'live' ? 'Race ends in' : STATUS[l.status]}</T>
          {l.status === 'open' || l.status === 'live' ? <Tote f="black" style={[ink, { fontSize: 34, lineHeight: 38 }]} until={l.status === 'open' ? l.lockTs : l.endTs} /> : null}
        </View>
        <T f="semi" style={[ink, { fontSize: 15 }]}>{players(l.entries)}</T>
      </View>
      <View style={{ marginTop: 14, backgroundColor: C.deep, borderRadius: 8, paddingVertical: 12, alignItems: 'center' }}>
        <T f="bold" style={{ fontSize: 18, color: C.silk }}>{l.status === 'open' ? 'Draft your five' : 'Watch the race'}</T>
      </View>
    </Sink>
  )
}

// Ekor Pro, paid in SKR: earlier rug alerts and more private leagues. The payment is a sponsored transfer the
// server checks onchain before it counts.
function ProCard({ me }: { me: string }) {
  const pro = useQuery({ queryKey: ['pro', me], queryFn: () => api.pro(me) })
  const send = useSponsoredTx()
  const { signMessages } = useWallet()
  // Devnet only: 100 SKR from the faucet, signed by the wallet, so Pro can be tried straight away.
  const top = useMutation({
    mutationFn: async () => {
      const ts = Date.now()
      return api.faucet({ player: me, ts, signed: getBase64Decoder().decode(await signMessages(actionMessage('faucet', me, ts))) })
    },
  })
  const buy = useMutation({
    mutationFn: async () => {
      const { tx } = await api.proTx(me)
      return api.proConfirm(me, await send(tx))
    },
    onSuccess: () => void pro.refetch(),
  })
  if (!pro.data) return null
  const p = pro.data
  return (
    <View style={{ marginTop: 20, borderWidth: 1.5, borderColor: C.silk, borderRadius: 12, padding: 16 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <T f="display" style={{ fontSize: 26 }}>Ekor Pro</T>
        <T f="bold" style={{ fontSize: 16, color: C.silk }}>{p.active ? `Active until ${new Date(p.until).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : `${Number(p.price) / 1e6} SKR for ${p.days} days`}</T>
      </View>
      {p.perks.map((x) => <T key={x} style={{ fontSize: 15, color: C.dim, marginTop: 4 }}>{x}</T>)}
      {p.active ? null : (
        <View style={{ marginTop: 12 }}>
          <Btn label="Get Ekor Pro" kind="ghost" onPress={() => buy.mutate()} busy={buy.isPending} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
            <T style={{ fontSize: 14, color: C.mute }}>Paid in devnet SKR.</T>
            <Pressable onPress={() => top.mutate()} disabled={top.isPending || top.isSuccess} hitSlop={14} accessibilityRole="button">
              <T f="bold" style={{ fontSize: 15, color: C.silk }}>{top.isSuccess ? '100 devnet SKR are in your wallet.' : top.isPending ? 'Waiting for your wallet…' : 'Get 100 SKR'}</T>
            </Pressable>
          </View>
        </View>
      )}
      <Err e={buy.error ?? top.error} />
    </View>
  )
}

function Row({ l, k }: { l: League; k?: string }) {
  return (
    <Pressable
      onPress={() => router.push(`/league/${l.id}${k ? `?k=${k}` : ''}`)}
      accessibilityRole="button"
      style={({ pressed }) => ({ paddingVertical: 14, borderTopWidth: 1, borderColor: C.rail, opacity: pressed ? 0.7 : 1 })}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <T raw f="display" style={{ fontSize: 24 }}>{l.name}</T>
        <T f="semi" style={{ fontSize: 15, color: C.dim }}>{players(l.entries)}</T>
      </View>
      <T style={{ fontSize: 15, color: C.dim, marginTop: 2 }}>{timing(l)}{l.private ? `, ${FORMAT[l.format].label.toLowerCase()} with friends` : ''}</T>
    </Pressable>
  )
}

export default function Home() {
  const insets = useSafeAreaInsets()
  const { account, connect, disconnect, onSeeker } = useWallet()
  const { lang, setLang } = useLang()
  const leagues = useQuery({ queryKey: ['leagues'], queryFn: api.leagues, refetchInterval: 30_000 })
  const sgt = useQuery({ queryKey: ['sgt', account?.address], queryFn: () => api.sgt(account!.address), enabled: !!account })
  const wallet = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn() })
  const record = useQuery({ queryKey: ['player', account?.address], queryFn: () => api.player(account!.address), enabled: !!account })
  // Private leagues this phone created or was invited to: fetched with their keys, newest first.
  const mine = useQuery({
    queryKey: ['mine'],
    queryFn: async () => (await Promise.all((await getMine()).map(async (m) => ({ l: await api.league(m.id, m.k).catch(() => null), k: m.k })))).filter((x) => x.l),
  })
  const st = record.data?.stats
  // First launch: explain the rules once.
  useEffect(() => {
    void AsyncStorage.getItem(SEEN_HOW).then((v) => v || router.push('/how'))
  }, [])
  const list = leagues.data ?? []
  const open = list.filter((l) => l.status === 'open')
  const rest = list.filter((l) => l.status !== 'open')

  return (
    <View style={{ flex: 1, backgroundColor: C.turf }}>
      <Turf />
      <ScrollView
      style={{ flex: 1, backgroundColor: 'transparent' }}
      contentContainerStyle={{ paddingTop: insets.top + 20, paddingBottom: insets.bottom + 16, paddingHorizontal: 20 }}
      refreshControl={<RefreshControl refreshing={leagues.isRefetching} onRefresh={() => void leagues.refetch()} tintColor={C.silk} />}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <T f="black" style={{ fontSize: 76, lineHeight: 80, letterSpacing: -1 }}>ekor</T>
        {account ? (
          <Pressable onPress={() => wallet.mutate(disconnect)} hitSlop={14} accessibilityRole="button" accessibilityHint="Disconnects your wallet">
            <T f="bold" style={{ fontSize: 16, textAlign: 'right' }}>{short(account.address)}</T>
            <T style={{ fontSize: 14, color: C.dim, textAlign: 'right' }}>Disconnect</T>
          </Pressable>
        ) : null}
      </View>
      <T f="semi" style={{ fontSize: 20, lineHeight: 26, color: C.dim, marginBottom: 22 }}>
        Draft five long-tail Solana tokens. The ones still standing after seven days win the pot.
      </T>

      {account ? (
        <T style={{ fontSize: 15, color: sgt.data?.sgt ? C.silk : C.dim, marginBottom: 18 }}>
          {sgt.isLoading ? 'Checking for a Seeker Genesis Token…' : sgt.data?.sgt ? 'Seeker Genesis Token found: Seeker-only leagues are open to you' : 'No Seeker Genesis Token in this wallet'}
        </T>
      ) : (
        <View style={{ marginBottom: 24 }}>
          {onSeeker ? (
            // On a Seeker: the device's own wallet, through Seeker Connect's native button.
            <SeekerConnectButton onPress={() => wallet.mutate(connect)} theme="dark" style={{ height: 56 }} />
          ) : (
            <Btn label="Connect wallet" onPress={() => wallet.mutate(connect)} busy={wallet.isPending} />
          )}
          <T style={{ fontSize: 15, color: C.dim, marginTop: 8 }}>Ekor pays the network fees, so an empty wallet can play.</T>
        </View>
      )}
      <Err e={wallet.error} />

      {open.map((l) => <Ticket key={l.id} l={l} />)}
      {rest.map((l) => <Row key={l.id} l={l} />)}

      {st && st.leagues > 0 ? (
        <View style={{ marginTop: 18 }}>
          <T f="display" style={{ fontSize: 26, marginBottom: 6 }}>Your record</T>
          <View style={{ flexDirection: 'row', backgroundColor: C.deep, borderRadius: 10, padding: 12, gap: 10 }}>
            {[
              [String(st.leagues), st.leagues === 1 ? 'league played' : 'leagues played'],
              [st.best ? `#${st.best}` : 'None yet', 'best finish'],
              [String(st.podiums), 'top-three finishes'],
              [`${st.streak}`, st.streak === 1 ? 'week in a row' : 'weeks in a row'],
            ].map(([v, k]) => (
              <View key={k} style={{ flex: 1 }}>
                <T f="black" style={{ fontSize: 24, color: C.silk }} numberOfLines={1}>{v}</T>
                <T style={{ fontSize: 13, color: C.dim }}>{k}</T>
              </View>
            ))}
          </View>
          {record.data?.nfts.length ? (
            <View style={{ marginTop: 8, gap: 4 }}>
              {record.data.nfts.map((n) => (
                <Pressable key={n.mint} onPress={() => void Linking.openURL(`https://explorer.solana.com/address/${n.mint}?cluster=devnet`)} accessibilityRole="link" hitSlop={14}>
                  <T style={{ fontSize: 15, color: C.dim }}>
                    <T f="bold" style={{ fontSize: 15, color: C.silk }}>{n.title}</T> badge, {n.league}: <T style={{ fontSize: 15, textDecorationLine: 'underline', color: C.chalk }}>see it onchain</T>
                  </T>
                </Pressable>
              ))}
            </View>
          ) : null}
          {record.data?.badges.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              {record.data.badges.map((b) => (
                <View key={b} style={{ borderWidth: 1.5, borderColor: C.silk, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 4 }}>
                  <T f="bold" style={{ fontSize: 14, color: C.silk }}>{b}</T>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {account ? <ProCard me={account.address} /> : null}

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 20 }}>
        <T f="display" style={{ fontSize: 26 }}>Leagues with friends</T>
        <Pressable onPress={() => router.push('/create')} hitSlop={14} accessibilityRole="button">
          <T f="bold" style={{ fontSize: 17, color: C.silk }}>Create one</T>
        </Pressable>
      </View>
      {mine.data?.length ? mine.data.map(({ l, k }) => <Row key={l!.id} l={l!} k={k} />) : (
        <T style={{ fontSize: 15, color: C.dim, marginTop: 4 }}>Start a private league, or a head-to-head duel, and invite friends with a QR code.</T>
      )}
      {leagues.isLoading ? <T style={{ color: C.dim, fontSize: 16 }}>Loading leagues…</T> : null}
      {leagues.data?.length === 0 ? <T style={{ color: C.dim, fontSize: 16 }}>The next league opens soon. Pull down to refresh.</T> : null}
      <Err e={leagues.error} />

      <Pressable onPress={() => router.push('/radar')} accessibilityRole="button" style={({ pressed }) => ({ marginTop: 6, paddingVertical: 14, borderTopWidth: 1, borderBottomWidth: 1, borderColor: C.rail, opacity: pressed ? 0.7 : 1 })}>
        <T f="display" style={{ fontSize: 24 }}>Rug Radar</T>
        <T style={{ fontSize: 15, color: C.dim }}>Which long-tail tokens are losing their liquidity right now</T>
      </Pressable>
      <Pressable onPress={() => setLang(lang === 'en' ? 'id' : 'en')} hitSlop={14} accessibilityRole="button" style={{ marginTop: 16, alignSelf: 'flex-start' }}>
        <T raw f="bold" style={{ fontSize: 17, color: C.silk }}>{lang === 'en' ? 'Bahasa Indonesia' : 'English'}</T>
      </Pressable>
      <Pressable onPress={() => router.push('/how')} hitSlop={14} accessibilityRole="button" style={{ marginTop: 16, alignSelf: 'flex-start' }}>
        <T f="bold" style={{ fontSize: 17, color: C.silk }}>How to play</T>
      </Pressable>
      <Pressable onPress={() => router.push('/scan')} hitSlop={14} accessibilityRole="button" style={{ marginTop: 16, alignSelf: 'flex-start' }}>
        <T f="bold" style={{ fontSize: 17, color: C.silk }}>Scan an invite or check any token</T>
      </Pressable>
    </ScrollView>
    </View>
  )
}
