import { useQuery } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { Image, Pressable, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { api, usd } from '../../lib/api'
import { Detail } from '../../components/draft'
import { Attribution, C, T, TIER, TierTag } from '../../components/ui'

// What the scanner opens: the safety card for any Solana token, and whether this week's draft can pick it.
export default function TokenScreen() {
  const addr = useLocalSearchParams<{ addr: string }>().addr
  const insets = useSafeAreaInsets()
  const q = useQuery({ queryKey: ['token', addr], queryFn: () => api.token(addr), staleTime: 300_000 })
  const d = q.data
  const card = d?.card
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.turf }} contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16, paddingHorizontal: 20 }}>
      <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={14} accessibilityRole="button" style={{ marginBottom: 10 }}>
        <T f="semi" style={{ fontSize: 17, color: C.dim }}>‹ Back</T>
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        {d?.image ? <Image source={{ uri: d.image }} style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: C.rail }} /> : null}
        <View style={{ flex: 1 }}>
          <T f="black" style={{ fontSize: 44, lineHeight: 48 }} numberOfLines={1}>{d?.symbol ?? 'Token'}</T>
          <T style={{ fontSize: 15, color: C.dim }} numberOfLines={1}>{d?.name ?? addr}</T>
        </View>
        {d?.price ? <T f="display" style={{ fontSize: 22 }}>{d.price < 0.01 ? `$${d.price.toPrecision(3)}` : usd(d.price)}</T> : null}
      </View>
      {card ? (
        <View style={{ flexDirection: 'row', backgroundColor: C.deep, borderRadius: 10, marginTop: 14, overflow: 'hidden' }}>
          <View style={{ width: 5, backgroundColor: TIER[card.tier].color }} />
          <View style={{ flex: 1, padding: 12 }}>
            <T f="bold" style={{ fontSize: 17 }}>In this week's draft pool</T>
            <View style={{ flexDirection: 'row', columnGap: 12, marginTop: 2 }}>
              <TierTag tier={card.tier} />
              <T style={{ fontSize: 14, color: C.dim }}>Salary {card.cost}</T>
            </View>
          </View>
        </View>
      ) : d ? (
        <T style={{ fontSize: 15, color: C.dim, marginTop: 12 }}>Not in this week's draft pool. Here is how it checks out anyway.</T>
      ) : null}
      <Detail token={addr} />
      <Attribution />
    </ScrollView>
  )
}
