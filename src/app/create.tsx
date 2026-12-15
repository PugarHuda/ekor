import { getBase64Decoder } from '@solana/kit'
import { useMutation } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useWallet } from '../lib/wallet'
import { api, FORMAT, type Format, actionMessage } from '../lib/api'
import { Btn, C, Err, T } from '../components/ui'

const FORMATS: { f: Format; what: string }[] = [
  { f: 'top3', what: 'The top three split the pot 60/30/10.' },
  { f: 'winner', what: 'First place takes the whole pot.' },
  { f: 'fifty', what: 'Everyone in the top half gets an equal share.' },
  { f: 'duel', what: 'You against one friend. Winner takes all.' },
]
const STARTS = [{ m: 60, label: 'In 1 hour' }, { m: 360, label: 'In 6 hours' }, { m: 1440, label: 'Tomorrow' }]
const DAYS = [1, 3, 7]
const FEES = [{ v: '0', label: 'Free' }, { v: '10000000', label: '10 SKR' }, { v: '50000000', label: '50 SKR' }]

function Choice({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }}
      style={{ flex: 1, alignItems: 'center', paddingVertical: 12, borderRadius: 8, backgroundColor: on ? C.silk : C.deep }}>
      <T f="bold" style={{ fontSize: 16, color: on ? C.deep : C.chalk }}>{label}</T>
    </Pressable>
  )
}

// A league for friends: private (reached by its QR or link), its own format, timing and length.
export default function Create() {
  const insets = useSafeAreaInsets()
  const { account, connect, signMessages } = useWallet()
  const [name, setName] = useState('')
  const [format, setFormat] = useState<Format>('top3')
  const [start, setStart] = useState(360)
  const [days, setDays] = useState(3)
  const [fee, setFee] = useState('0')
  const create = useMutation({
    mutationFn: async () => {
      const acc = account ?? (await connect())
      const ts = Date.now()
      const signed = getBase64Decoder().decode(await signMessages(actionMessage('create', acc.address, ts)))
      return api.createLeague({ creator: acc.address, name: name.trim(), format, startsInMin: start, days, entryFee: fee, ts, signed })
    },
    onSuccess: (l) => router.replace(`/league/${l.id}?invite=1&k=${l.invite}`),
  })
  const label = (t: string) => <T f="semi" style={{ fontSize: 16, color: C.dim, marginTop: 22, marginBottom: 8 }}>{t}</T>
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.turf }} contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24, paddingHorizontal: 20 }} keyboardShouldPersistTaps="handled">
      <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={14} accessibilityRole="button" style={{ marginBottom: 6 }}>
        <T f="semi" style={{ fontSize: 17, color: C.dim }}>‹ Leagues</T>
      </Pressable>
      <T f="black" style={{ fontSize: 46, lineHeight: 50 }}>New league</T>
      <T style={{ fontSize: 16, lineHeight: 21, color: C.dim, marginTop: 4 }}>A private league for your friends. They join with its QR code or link, and nobody else can find it. Play for bragging rights, or set an entry fee and the fees become the pot.</T>

      {label('Name')}
      <TextInput
        value={name}
        onChangeText={setName}
        maxLength={32}
        placeholder="Friday long shots"
        placeholderTextColor={C.mute}
        accessibilityLabel="League name"
        style={{ backgroundColor: C.deep, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 12, color: C.chalk, fontSize: 18, fontFamily: 'BarlowSemiCondensed_600SemiBold' }}
      />

      {label('Format')}
      <View style={{ gap: 8 }}>
        {FORMATS.map(({ f, what }) => (
          <Pressable key={f} onPress={() => setFormat(f)} accessibilityRole="radio" accessibilityState={{ selected: format === f }}
            style={{ flexDirection: 'row', borderRadius: 8, overflow: 'hidden', backgroundColor: C.deep, borderWidth: 2, borderColor: format === f ? C.silk : 'transparent' }}>
            <View style={{ padding: 12, flex: 1 }}>
              <T f="bold" style={{ fontSize: 17, color: format === f ? C.silk : C.chalk }}>{FORMAT[f].label}</T>
              <T style={{ fontSize: 15, color: C.dim }}>{what}</T>
            </View>
          </Pressable>
        ))}
      </View>

      {label('Draft closes')}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {STARTS.map((s) => <Choice key={s.m} on={start === s.m} label={s.label} onPress={() => setStart(s.m)} />)}
      </View>

      {label('Entry fee (devnet SKR, the fees are the pot)')}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {FEES.map((f) => <Choice key={f.v} on={fee === f.v} label={f.label} onPress={() => setFee(f.v)} />)}
      </View>

      {label('Runs for')}
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 28 }}>
        {DAYS.map((d) => <Choice key={d} on={days === d} label={`${d} ${d === 1 ? 'day' : 'days'}`} onPress={() => setDays(d)} />)}
      </View>

      <Btn label={name.trim().length < 3 ? 'Name your league' : 'Create league'} onPress={() => create.mutate()} busy={create.isPending} disabled={name.trim().length < 3} />
      <T style={{ fontSize: 14, color: C.mute, textAlign: 'center', marginTop: 8 }}>The league is created on Solana devnet. Ekor pays the fees.</T>
      <Err e={create.error} />
    </ScrollView>
  )
}
