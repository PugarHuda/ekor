import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Animated, Pressable, View } from 'react-native'
import Svg, { Polyline } from 'react-native-svg'
import { useWallet } from '../lib/wallet'
import { api, usd, type Card, type LeagueDetail, type Tier } from '../lib/api'
import { setFollowed } from '../lib/store'
import { useSponsoredTx } from '../lib/use-sponsored-tx'
import { refresh, startBackground } from '../widget/background'
import { Attribution, Btn, C, Err, feel, Form, Pct, Pop, T, TIER, TierTag, TokenLogo } from './ui'

const RULES = { picks: 5, cap: 90, minFresh: 1, maxMapan: 2, benchMaxCost: 12 }
const FILTER = { all: 'All', fresh: 'Fresh', menengah: 'Mid', mapan: 'Established' } as const
const age = (d: number) => (d < 1 ? 'Under a day old' : `${Math.round(d)} ${Math.round(d) === 1 ? 'day' : 'days'} old`)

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
      <Polyline points={pts} fill="none" stroke={ys[ys.length - 1] >= ys[0] ? C.silk : C.loss} strokeWidth={2.5} />
    </Svg>
  )
}

// Safety card for any Solana token: draft rows and the scanner both use it.
export function Detail({ token }: { token: string }) {
  const q = useQuery({ queryKey: ['token', token], queryFn: () => api.token(token), staleTime: 300_000 })
  if (q.isLoading) return <T style={{ fontSize: 15, color: C.dim, marginTop: 10 }}>Reading onchain data…</T>
  const d = q.data
  if (!d) return <Err e={q.error} />
  const flag = (bad: boolean, label: string) => (
    <T f="semi" style={{ fontSize: 16, color: bad ? C.loss : C.chalk }}>
      {bad ? '✕' : '✓'}  {label}
    </T>
  )
  const tr = d.trades24
  const sellHeavy = !!tr && tr.sells > tr.buys * 1.5
  const facts = [d.holders ? `${Number(d.holders).toLocaleString('en-US')} holders` : null, `GT score ${d.gtScore ? Number(d.gtScore).toFixed(0) : 'n/a'}`, d.card ? `FDV ${usd(d.card.fdv)}` : d.liq ? `Liquidity ${usd(d.liq)}` : null].filter(Boolean)
  return (
    <View style={{ marginTop: 12, gap: 4 }}>
      <T style={{ fontSize: 14, color: C.dim }}>Price, last 7 days</T>
      <Spark ys={d.chart ?? []} />
      {flag(d.mintAuthority !== 'no', 'Mint authority revoked')}
      {flag(d.freezeAuthority !== 'no', 'Freeze authority revoked')}
      {d.top10Pct != null ? flag(d.top10Pct > 50, `Top 10 holders own ${Number(d.top10Pct).toFixed(0)}%`) : null}
      {tr ? flag(sellHeavy, `Last 24h: ${tr.buys.toLocaleString('en-US')} buys, ${tr.sells.toLocaleString('en-US')} sells${sellHeavy ? ', heavy selling' : ''}`) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, marginTop: 4 }}>
        {facts.map((x) => <T key={x} style={{ fontSize: 15, color: C.dim }}>{x}</T>)}
      </View>
      {d.description ? <T style={{ fontSize: 15, lineHeight: 20, color: C.dim }} numberOfLines={3}>{d.description}</T> : null}
    </View>
  )
}

// One runner on the card: tier silk on the left, name and form in the middle, salary on the right.
function CardRow({ c, picked, benched, onToggle }: { c: Card; picked: boolean; benched?: boolean; onToggle: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: picked }}
      accessibilityLabel={`${c.symbol}, ${TIER[c.tier].label}, salary ${c.cost}`}
      style={({ pressed }) => ({ flexDirection: 'row', backgroundColor: picked ? '#16503C' : pressed ? '#12473A' : 'transparent', borderBottomWidth: 1, borderColor: C.rail })}
    >
      <View style={{ width: 5, backgroundColor: TIER[c.tier].color, opacity: picked ? 1 : 0.75 }} />
      <View style={{ flex: 1, paddingVertical: 14, paddingLeft: 12, paddingRight: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ width: 42, height: 42, borderRadius: 21, marginRight: 12, borderWidth: 2.5, borderColor: picked ? C.silk : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
            <TokenLogo uri={c.image} symbol={c.symbol} color={TIER[c.tier].color} />
          </View>
          <View style={{ flex: 1 }}>
            <T raw f="display" style={{ fontSize: 24, lineHeight: 27 }} numberOfLines={1}>{c.symbol}</T>
            <View style={{ flexDirection: 'row', columnGap: 10 }}>
              <TierTag tier={c.tier} />
              {benched ? <T f="bold" style={{ fontSize: 14, color: C.silk }}>On the bench</T> : <T style={{ fontSize: 14, color: C.dim }}>{age(c.ageDays)}</T>}
            </View>
          </View>
          <View style={{ alignItems: 'flex-end', marginLeft: 8 }}>
            <T f="black" style={{ fontSize: 32, lineHeight: 34, color: picked ? C.silk : C.chalk }}>{c.cost}</T>
            <Pct v={c.change24} size={14} />
          </View>
        </View>
        <View style={{ flexDirection: 'row', columnGap: 16, marginTop: 6, marginLeft: 54 }}>
          <T style={{ fontSize: 15, color: C.dim }}>Liquidity {usd(c.liq)}</T>
          <T style={{ fontSize: 15, color: C.dim }}>Volume {usd(c.vol24)}</T>
        </View>
        {c.form?.length ? <View style={{ marginTop: 6, marginLeft: 54 }}><Form days={c.form} /></View> : null}
        <Pressable onPress={() => setOpen(!open)} hitSlop={14} style={{ marginTop: 6, marginLeft: 54, alignSelf: 'flex-start' }} accessibilityRole="button">
          <T f="bold" style={{ fontSize: 15, color: C.silk }}>{open ? 'Hide details' : 'Check token safety'}</T>
        </Pressable>
        {open ? <View style={{ marginLeft: 54 }}><Detail token={c.token} /></View> : null}
      </View>
    </Pressable>
  )
}

export function useDraft(league: LeagueDetail | undefined, onEntered: () => void, k?: string) {
  const { account, connect } = useWallet()
  const send = useSponsoredTx()
  const [picks, setPicks] = useState<string[]>([])
  const [bench, setBench] = useState<string | null>(null)
  const [captain, setCaptain] = useState(0)
  const [filter, setFilter] = useState<Tier | 'all'>('all')
  const byToken = useMemo(() => new Map((league?.universe ?? []).map((c) => [c.token, c])), [league?.universe])
  const sel = picks.map((p) => byToken.get(p)!)
  const spent = sel.reduce((a, c) => a + c.cost, 0)

  const toggle = (t: string) => {
    const i = picks.indexOf(t)
    const full = i < 0 && t !== bench && picks.length === RULES.picks && (byToken.get(t)?.cost ?? 99) > RULES.benchMaxCost
    if (!full) feel.pick() // no tick for a tap that changes nothing
    if (t === bench) return setBench(null)
    // A full team: a cheap token goes on the bench instead (it steps in if a pick gets rugged).
    if (i < 0 && picks.length === RULES.picks) return (byToken.get(t)?.cost ?? 99) <= RULES.benchMaxCost && setBench(t)
    if (i < 0) return setPicks([...picks, t])
    setPicks(picks.filter((x) => x !== t))
    if (i === captain) setCaptain(0)
    else if (i < captain) setCaptain(captain - 1)
  }

  const enter = useMutation({
    mutationFn: async () => {
      const acc = account ?? (await connect())
      const { tx } = await api.enterTx(league!.id, { player: acc.address, picks, captain, bench: bench ?? undefined }, k)
      await send(tx)
      await api.sync(league!.id, k)
      await setFollowed({ leagueId: league!.id, player: acc.address, k })
      await startBackground().catch(() => {})
      await refresh().catch(() => {})
    },
    onSuccess: onEntered,
  })
  return { league, picks, sel, spent, captain, setCaptain: (i: number) => { feel.captain(); setCaptain(i) }, filter, setFilter, toggle, enter, why: problem(sel), bench: bench ? byToken.get(bench) ?? null : null }
}
type DraftState = ReturnType<typeof useDraft>

// Picks so far against each tier's limit, like position counters in a fantasy draft.
const quota = (d: DraftState, f: Tier | 'all') => {
  const n = d.sel.filter((c) => f === 'all' || c.tier === f).length
  return f === 'all' ? `${n} of ${RULES.picks}` : f === 'fresh' ? `${n}, need 1` : f === 'mapan' ? `${n}, max 2` : `${n} picked`
}

export function DraftList({ d }: { d: DraftState }) {
  const list = d.league!.universe.filter((c) => d.filter === 'all' || c.tier === d.filter)
  return (
    <View>
      <View style={{ flexDirection: 'row', backgroundColor: C.deep, borderRadius: 10, padding: 4, marginBottom: 14 }}>
        {(['all', 'fresh', 'menengah', 'mapan'] as const).map((f) => {
          const on = d.filter === f
          return (
            <Pressable
              key={f}
              onPress={() => d.setFilter(f)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              style={{ flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 7, backgroundColor: on ? C.silk : 'transparent' }}
            >
              <T f="bold" style={{ fontSize: 16, color: on ? C.deep : f === 'all' ? C.chalk : TIER[f].color }}>{FILTER[f]}</T>
              <T f="semi" style={{ fontSize: 12, color: on ? C.deep : C.dim }}>{quota(d, f)}</T>
            </Pressable>
          )
        })}
      </View>
      <Attribution />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4, paddingBottom: 6, borderBottomWidth: 1, borderColor: C.rail }}>
        <T style={{ fontSize: 14, color: C.dim }}>{list.length} tokens in the draft pool</T>
        <T style={{ fontSize: 14, color: C.dim }}>Salary, 24h change</T>
      </View>
      {list.map((c) => <CardRow key={c.token} c={c} picked={d.picks.includes(c.token)} benched={d.bench?.token === c.token} onToggle={() => d.toggle(c.token)} />)}
    </View>
  )
}

// The salary bar slides to its new width instead of jumping.
function Fill({ pct, color }: { pct: number; color: string }) {
  const v = useRef(new Animated.Value(pct)).current
  useEffect(() => { Animated.spring(v, { toValue: pct, useNativeDriver: false, speed: 16, bounciness: 6 }).start() }, [v, pct])
  return <Animated.View style={{ width: v.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'], extrapolate: 'clamp' }), height: '100%', backgroundColor: color }} />
}

// Pinned to the bottom of the league screen: the team, the salary cap and the lock button stay in reach.
export function DraftBar({ d }: { d: DraftState }) {
  const over = d.spent > RULES.cap
  return (
    <View style={{ backgroundColor: C.deep, paddingHorizontal: 20, paddingTop: 12 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
        <T f="display" style={{ fontSize: 22 }}>Your five</T>
        <T f="bold" style={{ fontSize: 16, color: over ? C.loss : C.chalk }}>
          {d.spent} of {RULES.cap} salary
        </T>
      </View>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: C.rail, marginBottom: 10, overflow: 'hidden' }}>
        <Fill pct={Math.min(100, (d.spent / RULES.cap) * 100)} color={over ? C.loss : C.silk} />
      </View>
      <View style={{ flexDirection: 'row', gap: 6, marginBottom: 6 }}>
        {Array.from({ length: RULES.picks }, (_, i) => {
          const c = d.sel[i]
          const cap = !!c && i === d.captain
          return (
            <Pop key={c ? `${i}-${c.token}` : `e${i}`} style={{ flex: 1 }}>
            <Pressable
              disabled={!c}
              onPress={() => d.setCaptain(i)}
              accessibilityLabel={c ? `${c.symbol}${cap ? ', captain' : ', make captain'}` : 'empty pick'}
              style={{ height: 50, borderRadius: 8, flexDirection: 'row', overflow: 'hidden', backgroundColor: c ? C.rail : 'transparent', borderWidth: c ? (cap ? 2 : 0) : 1.5, borderStyle: c ? 'solid' : 'dashed', borderColor: cap ? C.silk : C.rail }}
            >
              {c ? <View style={{ width: 4, backgroundColor: TIER[c.tier].color }} /> : null}
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                {c ? (
                  <>
                    <T raw f="display" style={{ fontSize: 16 }} numberOfLines={1}>{c.symbol}</T>
                    <T f="semi" style={{ fontSize: 12, color: cap ? C.silk : C.dim }}>{cap ? 'Captain ×2' : c.cost}</T>
                  </>
                ) : (
                  <T f="display" style={{ fontSize: 18, color: C.mute }}>{i + 1}</T>
                )}
              </View>
            </Pressable>
            </Pop>
          )
        })}
      </View>
      <T style={{ fontSize: 14, color: C.dim, marginBottom: 10 }}>
        {d.bench
          ? `Bench: ${d.bench.symbol}. It steps in if one of your picks gets rugged. Tap it again to remove it.`
          : d.picks.length === RULES.picks
            ? `Tap a pick to make it captain (scores double). Optional: tap a token with salary ${RULES.benchMaxCost} or less to put it on the bench.`
            : 'Tap a pick to make it your captain. The captain scores double.'}
      </T>
      <Btn label={d.why ?? 'Lock team & enter'} onPress={() => d.enter.mutate()} busy={d.enter.isPending} disabled={!!d.why} />
      <T style={{ fontSize: 13, color: C.mute, textAlign: 'center', marginTop: 6 }}>Your picks are written to Solana. Ekor pays the network fee.</T>
      <Err e={d.enter.error} />
    </View>
  )
}
