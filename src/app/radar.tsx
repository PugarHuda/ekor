import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { api, usd } from '../lib/api'
import { Attribution, C, Err, T, TIER, TierTag, TokenLogo } from '../components/ui'

const keptColor = (k: number) => (k < 20 ? C.loss : k < 50 ? '#FFB27A' : C.chalk)

// Rug Radar: every token in the current draft pool, most drained first. Useful whether or not you play.
export default function RadarScreen() {
  const insets = useSafeAreaInsets()
  const q = useQuery({ queryKey: ['radar'], queryFn: () => api.radar(), refetchInterval: 120_000 })
  const d = q.data
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: C.turf }}
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16, paddingHorizontal: 20 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={C.silk} />}
    >
      <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={12} accessibilityRole="button" style={{ marginBottom: 6 }}>
        <T f="semi" style={{ fontSize: 17, color: C.dim }}>‹ Leagues</T>
      </Pressable>
      <T f="black" style={{ fontSize: 46, lineHeight: 50 }}>Rug Radar</T>
      <T style={{ fontSize: 16, lineHeight: 21, color: C.dim, marginTop: 4 }}>
        {d ? `${d.tokens.length} tokens from ${d.name}'s draft pool, ranked by how much liquidity has left ${d.phase}.` : 'Draft-pool tokens ranked by how much liquidity has left.'}
      </T>
      {d ? (
        <View style={{ flexDirection: 'row', backgroundColor: C.deep, borderRadius: 10, padding: 12, marginTop: 14, marginBottom: 6, gap: 10 }}>
          {d.tiers.map((t) => (
            <View key={t.tier} style={{ flex: 1 }}>
              <T f="black" style={{ fontSize: 26, color: TIER[t.tier].color }}>{t.drained} of {t.tokens}</T>
              <T style={{ fontSize: 14, color: C.dim }}>{TIER[t.tier].label} lost half or more</T>
            </View>
          ))}
        </View>
      ) : null}
      <Attribution />
      {q.isLoading ? <T style={{ color: C.dim, fontSize: 16 }}>Reading the snapshots…</T> : null}
      <Err e={q.error} />
      <View style={{ borderTopWidth: 1, borderColor: C.rail }}>
        {d?.tokens.map((t) => (
          <Pressable
            key={t.token}
            onPress={() => router.push(`/token/${t.token}`)}
            accessibilityRole="button"
            accessibilityLabel={`${t.symbol}, liquidity kept ${t.kept} percent`}
            style={({ pressed }) => ({ flexDirection: 'row', borderBottomWidth: 1, borderColor: C.rail, opacity: pressed ? 0.7 : 1 })}
          >
            <View style={{ width: 5, backgroundColor: TIER[t.tier].color }} />
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingLeft: 12, gap: 12 }}>
              <TokenLogo uri={t.image} symbol={t.symbol} color={TIER[t.tier].color} />
              <View style={{ flex: 1 }}>
                <T f="display" style={{ fontSize: 22 }} numberOfLines={1}>{t.symbol}</T>
                <View style={{ flexDirection: 'row', columnGap: 10 }}>
                  <TierTag tier={t.tier} />
                  <T style={{ fontSize: 14, color: C.dim }}>{usd(t.liq)} left</T>
                </View>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <T f="black" style={{ fontSize: 30, lineHeight: 33, color: keptColor(t.kept) }}>{t.kept}%</T>
                <T style={{ fontSize: 13, color: C.dim }}>liquidity kept</T>
              </View>
            </View>
          </Pressable>
        ))}
      </View>
      {d && !d.tokens.length ? <T style={{ color: C.dim, fontSize: 16, marginTop: 10 }}>No snapshots yet. The first ones land within 15 minutes of a league opening.</T> : null}
    </ScrollView>
  )
}
