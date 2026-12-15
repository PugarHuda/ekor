import AsyncStorage from '@react-native-async-storage/async-storage'
import { router } from 'expo-router'
import { ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Btn, C, T, TIER, Turf } from '../components/ui'

export const SEEN_HOW = 'ekor:seen-how'

const STEPS: { title: string; body: string; extra?: string }[] = [
  {
    title: 'Draft five long shots',
    body: 'Pick five tokens from this week’s pool under a 90 salary cap. Deeper, busier pools cost more.',
    extra: 'tiers',
  },
  {
    title: 'Survive the week',
    body: 'For seven days CoinGecko data is snapshotted every 15 minutes. A token scores on its price return, capped, and on how much of its liquidity stayed. Under 20% left counts as a rug: minus 60.',
  },
  {
    title: 'Captain and bench',
    body: 'Your captain scores double. Add an optional bench pick with salary 12 or less: it steps in for the first of your five that gets rugged.',
  },
  {
    title: 'Beat the Index, win the pot',
    body: 'The Ekor Index is the most liquid team the rules allow, shown as a benchmark. The top three split the pot 60/30/10, paid by a Solana program. Every snapshot is public, and anyone can challenge the results.',
  },
]

// How to play: shown once on first launch, and from the home screen any time after.
export default function How() {
  const insets = useSafeAreaInsets()
  const done = async () => {
    await AsyncStorage.setItem(SEEN_HOW, '1')
    router.canGoBack() ? router.back() : router.replace('/')
  }
  return (
    <View style={{ flex: 1, backgroundColor: C.turf }}>
      <Turf />
      <ScrollView style={{ flex: 1, backgroundColor: 'transparent' }} contentContainerStyle={{ paddingTop: insets.top + 20, paddingBottom: insets.bottom + 24, paddingHorizontal: 20 }}>
      <T f="black" style={{ fontSize: 52, lineHeight: 56 }}>How to play</T>
      <T style={{ fontSize: 17, color: C.dim, marginTop: 4, marginBottom: 18 }}>A weekly fantasy league for long-tail Solana tokens. Four things to know.</T>
      {STEPS.map((s, i) => (
        <View key={s.title} style={{ flexDirection: 'row', gap: 14, paddingVertical: 14, borderTopWidth: 1, borderColor: C.rail }}>
          <T f="black" style={{ fontSize: 40, lineHeight: 42, color: C.silk, width: 28 }}>{i + 1}</T>
          <View style={{ flex: 1 }}>
            <T f="display" style={{ fontSize: 24 }}>{s.title}</T>
            <T style={{ fontSize: 16, lineHeight: 22, color: C.dim, marginTop: 2 }}>{s.body}</T>
            {s.extra === 'tiers' ? (
              <View style={{ marginTop: 8, gap: 4 }}>
                {(['fresh', 'menengah', 'mapan'] as const).map((t) => (
                  <View key={t} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ width: 5, height: 18, backgroundColor: TIER[t].color }} />
                    <T f="semi" style={{ fontSize: 15, color: TIER[t].color }}>{TIER[t].label} {TIER[t].mult}</T>
                    <T style={{ fontSize: 15, color: C.dim }}>
                      {t === 'fresh' ? 'pool under a week old, at least one' : t === 'mapan' ? 'FDV over $50M, at most two' : 'everything in between'}
                    </T>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </View>
      ))}
      <View style={{ marginTop: 16 }}>
        <Btn label="Let's play" onPress={() => void done()} />
      </View>
      <T style={{ fontSize: 14, color: C.mute, textAlign: 'center', marginTop: 8 }}>Runs on Solana devnet. Ekor pays the network fees.</T>
    </ScrollView>
    </View>
  )
}
