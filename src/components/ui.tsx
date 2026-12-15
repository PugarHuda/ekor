import { useState } from 'react'
import { ActivityIndicator, Image, Linking, Pressable, Text, View, type TextProps } from 'react-native'
import type { Tier } from '../lib/api'
import { translate, useLang } from '../lib/i18n'

// Racecard palette: turf, chalk and one silk yellow. Long-tail tokens are the long shots.
export const C = {
  turf: '#0F3D2E',
  deep: '#0A2C21',
  rail: '#1D5442',
  chalk: '#F1EEDF',
  dim: '#A3C4B4',
  mute: '#7FAA95', // 4.6:1 on turf
  silk: '#FFCC33',
  loss: '#FF7A66',
}

// Big Shoulders for names and numbers (tote-board signage), Barlow Semi Condensed for everything else.
// Files live in assets/fonts and are embedded by the expo-font plugin; the family name is the file name.
const FONT = {
  display: 'BigShouldersDisplay_800ExtraBold',
  black: 'BigShouldersDisplay_900Black',
  body: 'BarlowSemiCondensed_500Medium',
  semi: 'BarlowSemiCondensed_600SemiBold',
  bold: 'BarlowSemiCondensed_700Bold',
}
export type Face = keyof typeof FONT

// raw: text written by people (chat, league names, token symbols) is never translated.
export function T({ f = 'body', style, children, raw, ...p }: TextProps & { f?: Face; raw?: boolean }) {
  const { lang } = useLang() // whole-string translation for Bahasa Indonesia (src/lib/i18n.tsx)
  // Large system font sizes still apply, capped so condensed layouts don't break.
  return (
    <Text maxFontSizeMultiplier={1.3} {...p} style={[{ fontFamily: FONT[f], color: C.chalk }, style]}>
      {typeof children === 'string' && !raw ? translate(children, lang) : children}
    </Text>
  )
}

export function Btn({ label, onPress, busy, disabled, kind = 'primary' }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean; kind?: 'primary' | 'ghost' }) {
  const off = disabled || busy
  const primary = kind === 'primary'
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off }}
      style={({ pressed }) => ({
        height: 54,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 20,
        backgroundColor: primary ? (off ? C.rail : pressed ? '#E6B520' : C.silk) : pressed ? C.deep : 'transparent',
        borderWidth: primary ? 0 : 1.5,
        borderColor: C.rail,
      })}
    >
      {busy ? (
        <ActivityIndicator color={primary ? C.deep : C.silk} />
      ) : (
        <T f="bold" style={{ fontSize: 18, color: primary ? (off ? C.dim : C.deep) : C.chalk }}>
          {label}
        </T>
      )}
    </Pressable>
  )
}

// Each tier wears its own silk colour, like a runner's colours on a racecard.
export const TIER: Record<Tier, { label: string; color: string; mult: string }> = {
  fresh: { label: 'Fresh', color: '#FF9466', mult: '×1.5' },
  menengah: { label: 'Mid', color: '#86CCF5', mult: '×1.2' },
  mapan: { label: 'Established', color: '#D9D3BC', mult: '×1' },
}
export const TierTag = ({ tier }: { tier: Tier }) => (
  <T f="semi" style={{ fontSize: 14, color: TIER[tier].color }}>
    {TIER[tier].label} {TIER[tier].mult}
  </T>
)

// A token's logo, or its first letter in the tier colour when there is no image or it fails to load.
export function TokenLogo({ uri, symbol, color, size = 34 }: { uri: string | null; symbol: string; color: string; size?: number }) {
  const [failed, setFailed] = useState(false)
  const round = { width: size, height: size, borderRadius: size / 2, backgroundColor: C.rail }
  return uri && !failed ? (
    <Image source={{ uri }} style={round} onError={() => setFailed(true)} accessibilityIgnoresInvertColors />
  ) : (
    <View style={[round, { alignItems: 'center', justifyContent: 'center' }]}>
      <T f="display" style={{ fontSize: size * 0.53, color }}>{symbol.slice(0, 1).toUpperCase()}</T>
    </View>
  )
}

// Racecard form figures: one square per day, silk for up, red for down.
export function Form({ days }: { days?: number[] }) {
  if (!days?.length) return null
  const up = days.filter((d) => d > 0).length
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }} accessible accessibilityLabel={`Form: up ${up} of the last ${days.length} days`}>
      <T style={{ fontSize: 14, color: C.dim, marginRight: 4 }}>Form</T>
      {days.map((d, i) => <View key={i} style={{ width: 9, height: 15, borderRadius: 2, backgroundColor: d > 0 ? C.silk : d < 0 ? C.loss : C.rail }} />)}
    </View>
  )
}

export const Pct = ({ v, size = 15 }: { v: number; size?: number }) => (
  <T f="bold" style={{ fontSize: size, color: v >= 0 ? C.chalk : C.loss }}>
    {v >= 0 ? '▲' : '▼'} {Math.abs(v) >= 1000 ? Math.round(Math.abs(v)).toLocaleString('en-US') : Math.abs(v).toFixed(1)}%
  </T>
)

// CoinGecko attribution guide: linked text, next to the data it covers.
const CG_URL = 'https://www.coingecko.com/en/api/?utm_source=ekor&utm_medium=referral'
export const Attribution = ({ center }: { center?: boolean }) => (
  <Pressable onPress={() => void Linking.openURL(CG_URL)} hitSlop={8} accessibilityRole="link" style={{ alignSelf: center ? 'center' : 'flex-start', paddingVertical: 6 }}>
    <T style={{ fontSize: 14, color: C.dim }}>
      Powered by <T f="semi" style={{ fontSize: 14, color: C.chalk, textDecorationLine: 'underline' }}>CoinGecko API</T>
    </T>
  </Pressable>
)

export const Err = ({ e }: { e: unknown }) =>
  e ? <T f="semi" style={{ color: C.loss, fontSize: 15, marginTop: 10 }}>{e instanceof Error ? e.message : String(e)}</T> : null
