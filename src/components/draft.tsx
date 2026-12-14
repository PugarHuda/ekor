import { useMutation, useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Image, Pressable, Text, View } from 'react-native'
import Svg, { Polyline } from 'react-native-svg'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { api, usd, type Card, type LeagueDetail, type Tier } from '../lib/api'
import { setFollowed } from '../lib/store'
import { useSponsoredTx } from '../lib/use-sponsored-tx'
import { refresh, startBackground } from '../widget/background'
import { Btn, Err, Pct, TierTag } from './ui'

const RULES = { picks: 5, cap: 90, minFresh: 1, maxMapan: 2 }
const FILTER = { all: 'All', fresh: 'Fresh', menengah: 'Mid', mapan: 'Established' } as const

function problem(sel: Card[]) {
  const cost = sel.reduce((a, c) => a + c.cost, 0)
  if (sel.length !== RULES.picks) return `Pick ${RULES.picks - sel.length} more`
  if (cost > RULES.cap) return `${cost - RULES.cap} over the salary cap`
  if (!sel.some((c) => c.tier === 'fresh')) return 'Pick at least 1 Fresh token'
  if (sel.filter((c) => c.tier === 'mapan').length > RULES.maxMapan) return 'At most 2 Established tokens'
  return null
}

function Spark({ ys }: { ys: number[] }) {
  if (ys.length < 2) return null
  const lo = Math.min(...ys), hi = Math.max(...ys)
  const pts = ys.map((y, i) => `${(i / (ys.length - 1)) * 300},${56 - ((y - lo) / (hi - lo || 1)) * 52}`).join(' ')
  return (
    <Svg width="100%" height={60} viewBox="0 0 300 60" preserveAspectRatio="none" accessibilityLabel="7-day price">
      <Polyline points={pts} fill="none" stroke={ys[ys.length - 1] >= ys[0] ? '#B6F36B' : '#FF6B6B'} strokeWidth={2} />
    </Svg>
  )
}

function Detail({ c }: { c: Card }) {
  const q = useQuery({ queryKey: ['token', c.token], queryFn: () => api.token(c.token, c.pool), staleTime: 300_000 })
  if (q.isLoading) return <Text className="text-xs text-[#8A968D] mt-3">Loading onchain data…</Text>
  const d = q.data
  if (!d) return <Err e={q.error} />
  const flag = (bad: boolean, label: string) => <Text className={`text-xs ${bad ? 'text-[#FF6B6B]' : 'text-[#B6F36B]'}`}>{bad ? '✕' : '✓'} {label}</Text>
  return (
    <View className="mt-3 pt-3 border-t border-[#222B25] gap-1">
      <Spark ys={d.chart ?? []} />
      {flag(d.mintAuthority !== 'no', 'Mint authority revoked')}
      {flag(d.freezeAuthority !== 'no', 'Freeze authority revoked')}
      {d.top10Pct != null ? flag(d.top10Pct > 50, `Top 10 holders own ${Number(d.top10Pct).toFixed(0)}%`) : null}
      <Text className="text-xs text-[#8A968D]">
        {d.holders ? `${Number(d.holders).toLocaleString('en-US')} holders · ` : ''}GT Score {d.gtScore ? Number(d.gtScore).toFixed(0) : '–'} · FDV {usd(c.fdv)}
      </Text>
      {d.description ? <Text className="text-xs text-[#8A968D]" numberOfLines={3}>{d.description}</Text> : null}
    </View>
  )
}

function CardRow({ c, picked, onToggle }: { c: Card; picked: boolean; onToggle: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: picked }}
      className={`rounded-2xl p-4 mb-2 border ${picked ? 'bg-[#1A2614] border-[#B6F36B]' : 'bg-[#141A16] border-[#222B25]'}`}
    >
      <View className="flex-row items-center">
        {c.image ? <Image source={{ uri: c.image }} style={{ width: 36, height: 36, borderRadius: 18, marginRight: 12, backgroundColor: "#222B25" }} /> : <View className="w-9 h-9 rounded-full mr-3 bg-[#222B25]" />}
        <View className="flex-1">
          <View className="flex-row items-center gap-2">
            <Text className="text-base font-bold text-[#F2F5F0]" numberOfLines={1}>{c.symbol}</Text>
            <TierTag tier={c.tier} />
          </View>
          <Text className="text-xs text-[#8A968D] mt-0.5" numberOfLines={1}>
            Liquidity {usd(c.liq)} · Vol {usd(c.vol24)} · {c.ageDays < 1 ? '<1' : Math.round(c.ageDays)}d
          </Text>
        </View>
        <View className="items-end ml-2">
          <Text className="text-lg font-black text-[#F2F5F0]">{c.cost}</Text>
          <Pct v={c.change24} className="text-xs" />
        </View>
      </View>
      <Pressable onPress={() => setOpen(!open)} hitSlop={8} className="mt-2" accessibilityRole="button">
        <Text className="text-xs font-semibold text-[#B6F36B]">{open ? 'Hide details' : 'Check token safety'}</Text>
      </Pressable>
      {open ? <Detail c={c} /> : null}
    </Pressable>
  )
}

export function Draft({ league, onEntered }: { league: LeagueDetail; onEntered: () => void }) {
  const { account, connect } = useMobileWallet()
  const send = useSponsoredTx()
  const [picks, setPicks] = useState<string[]>([])
  const [captain, setCaptain] = useState(0)
  const [filter, setFilter] = useState<Tier | 'all'>('all')
  const byToken = useMemo(() => new Map(league.universe.map((c) => [c.token, c])), [league.universe])
  const sel = picks.map((p) => byToken.get(p)!)
  const spent = sel.reduce((a, c) => a + c.cost, 0)
  const why = problem(sel)

  const toggle = (t: string) => {
    const i = picks.indexOf(t)
    if (i < 0) return picks.length < RULES.picks && setPicks([...picks, t])
    setPicks(picks.filter((x) => x !== t))
    if (i === captain) setCaptain(0)
    else if (i < captain) setCaptain(captain - 1)
  }

  const enter = useMutation({
    mutationFn: async () => {
      const acc = account ?? (await connect())
      const { tx } = await api.enterTx(league.id, { player: acc.address, picks, captain })
      await send(tx)
      await api.sync(league.id)
      await setFollowed({ leagueId: league.id, player: acc.address })
      await startBackground().catch(() => {})
      await refresh().catch(() => {})
    },
    onSuccess: onEntered,
  })

  const list = league.universe.filter((c) => filter === 'all' || c.tier === filter)
  return (
    <View>
      <View className="bg-[#141A16] rounded-3xl p-4 mb-4 border border-[#222B25]">
        <View className="flex-row justify-between mb-3">
          <Text className="text-sm text-[#8A968D]">Your team · tap a pick to make it captain (×2)</Text>
          <Text className={`text-sm font-bold ${spent > RULES.cap ? 'text-[#FF6B6B]' : 'text-[#F2F5F0]'}`}>
            {spent}/{RULES.cap}
          </Text>
        </View>
        <View className="flex-row gap-2">
          {Array.from({ length: RULES.picks }, (_, i) => {
            const c = sel[i]
            return (
              <Pressable
                key={i}
                disabled={!c}
                onPress={() => setCaptain(i)}
                accessibilityLabel={c ? `${c.symbol}${i === captain ? ', captain' : ''}` : 'empty slot'}
                className={`flex-1 h-16 rounded-xl items-center justify-center border ${c ? (i === captain ? 'border-[#B6F36B] bg-[#1A2614]' : 'border-[#222B25] bg-[#0B0F0C]') : 'border-dashed border-[#222B25]'}`}
              >
                {c ? (
                  <>
                    <Text className="text-xs font-bold text-[#F2F5F0]" numberOfLines={1}>{c.symbol}</Text>
                    {i === captain ? <Text className="text-[10px] font-black text-[#B6F36B]">CAPTAIN</Text> : <Text className="text-[10px] text-[#8A968D]">{c.cost}</Text>}
                  </>
                ) : (
                  <Text className="text-[#59635B]">+</Text>
                )}
              </Pressable>
            )
          })}
        </View>
      </View>

      <View className="flex-row gap-2 mb-3">
        {(['all', 'fresh', 'menengah', 'mapan'] as const).map((f) => (
          <Pressable
            key={f}
            onPress={() => setFilter(f)}
            className={`px-4 py-2 rounded-full border ${filter === f ? 'bg-[#B6F36B] border-[#B6F36B]' : 'border-[#222B25]'}`}
          >
            <Text className={`text-sm font-semibold ${filter === f ? 'text-[#0B0F0C]' : 'text-[#8A968D]'}`}>
              {FILTER[f]}
            </Text>
          </Pressable>
        ))}
      </View>

      {list.map((c) => <CardRow key={c.token} c={c} picked={picks.includes(c.token)} onToggle={() => toggle(c.token)} />)}

      <View className="mt-4">
        <Btn label={why ?? 'Lock team & enter'} onPress={() => enter.mutate()} busy={enter.isPending} disabled={!!why} />
        <Text className="text-xs text-[#59635B] text-center mt-2">Your picks are written to Solana. Ekor pays the network fee.</Text>
        <Err e={enter.error} />
      </View>
    </View>
  )
}
