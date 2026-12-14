import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import type { Tier } from '../lib/api'

export const C = { bg: '#0B0F0C', card: '#141A16', line: '#222B25', text: '#F2F5F0', dim: '#8A968D', lime: '#B6F36B', red: '#FF6B6B', amber: '#F5C451' }

export function Btn({ label, onPress, busy, disabled, kind = 'primary' }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean; kind?: 'primary' | 'ghost' }) {
  const off = disabled || busy
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      className={`h-14 rounded-2xl items-center justify-center px-6 ${kind === 'primary' ? 'bg-[#B6F36B] active:bg-[#9BD655]' : 'border border-[#222B25] active:bg-[#141A16]'} ${off ? 'opacity-40' : ''}`}
    >
      {busy ? (
        <ActivityIndicator color={kind === 'primary' ? C.bg : C.lime} />
      ) : (
        <Text className={`text-base font-bold ${kind === 'primary' ? 'text-[#0B0F0C]' : 'text-[#F2F5F0]'}`}>{label}</Text>
      )}
    </Pressable>
  )
}

const TIER: Record<Tier, { label: string; cls: string; mult: string }> = {
  mapan: { label: 'Mapan', cls: 'bg-[#1E2A3A] text-[#8DB8FF]', mult: '×1' },
  menengah: { label: 'Menengah', cls: 'bg-[#2E2A16] text-[#F5C451]', mult: '×1.2' },
  fresh: { label: 'Fresh', cls: 'bg-[#1F3316] text-[#B6F36B]', mult: '×1.5' },
}
export const TierTag = ({ tier }: { tier: Tier }) => (
  <Text className={`text-[11px] font-bold px-2 py-0.5 rounded-md overflow-hidden ${TIER[tier].cls}`}>
    {TIER[tier].label} {TIER[tier].mult}
  </Text>
)

export const Pct = ({ v, className = '' }: { v: number; className?: string }) => (
  <Text className={`font-semibold ${v >= 0 ? 'text-[#B6F36B]' : 'text-[#FF6B6B]'} ${className}`}>
    {v >= 0 ? '+' : ''}
    {v.toFixed(1)}%
  </Text>
)

export const Attribution = () => (
  <View className="items-center py-6">
    <Text className="text-xs text-[#59635B]">Data harga, likuiditas & pool oleh CoinGecko</Text>
  </View>
)

export const Err = ({ e }: { e: unknown }) =>
  e ? <Text className="text-[#FF6B6B] text-sm mt-3">{e instanceof Error ? e.message : String(e)}</Text> : null
