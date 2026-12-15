import { useMutation, useQuery } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Animated, Linking, Pressable, RefreshControl, ScrollView, Share, TextInput, View } from 'react-native'
import QRCode from 'react-native-qrcode-svg'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useWallet } from '../../lib/wallet'
import { actionMessage, API, api, countdown, FORMAT, short, skr, splitFor, type Board, type LeagueDetail, type Row, type TokenScore } from '../../lib/api'
import { useSponsoredTx } from '../../lib/use-sponsored-tx'
import { getBase64Decoder } from '@solana/kit'
import Svg, { Line, Polyline } from 'react-native-svg'
import NfcManager, { Ndef, NfcTech } from 'react-native-nfc-manager'
import { rememberLeague } from '../../lib/store'
import { pushActive, registerPush } from '../../lib/push'
import { DraftBar, DraftList, useDraft } from '../../components/draft'
import { Attribution, Btn, C, Err, feel, Pop, T, TIER, Tote, Turf } from '../../components/ui'

// Your score through the week (silk) against the Ekor Index (dashed), from the 15-minute snapshots.
function ScoreChart({ id, k, entry }: { id: number; k?: string; entry: string }) {
  const q = useQuery({ queryKey: ['history', id, entry], queryFn: () => api.history(id, entry, k), staleTime: 600_000 })
  const pts = q.data?.points ?? []
  if (pts.length < 2) return null
  const ys = pts.flatMap((p) => [p.score, p.index ?? p.score])
  const lo = Math.min(0, ...ys), hi = Math.max(...ys)
  const y = (v: number) => 74 - ((v - lo) / (hi - lo || 1)) * 70
  const line = (f: (p: (typeof pts)[number]) => number) => pts.map((p, i) => `${(i / (pts.length - 1)) * 300},${y(f(p))}`).join(' ')
  return (
    <View style={{ marginTop: 10, marginLeft: 48 }}>
      <T style={{ fontSize: 13, color: C.dim }}>Your score through the week, against the Ekor Index</T>
      <Svg width="100%" height={78} viewBox="0 0 300 78" preserveAspectRatio="none" accessibilityLabel="Score over the week">
        <Line x1="0" x2="300" y1={y(0)} y2={y(0)} stroke={C.rail} strokeWidth={1} />
        {pts[0].index != null ? <Polyline points={line((p) => p.index ?? 0)} fill="none" stroke={C.dim} strokeWidth={1.5} strokeDasharray="4 3" /> : null}
        <Polyline points={line((p) => p.score)} fill="none" stroke={C.silk} strokeWidth={2.5} />
      </Svg>
    </View>
  )
}

// Late swap: before the draft closes, replace one pick. Only replacements that keep the team legal are offered
// (salary cap, one Fresh, at most two Established, not the bench token); the program stores the change.
function LateSwap({ l, row, k, onDone }: { l: LeagueDetail; row: Row; k?: string; onDone: () => void }) {
  const { account } = useWallet()
  const send = useSponsoredTx()
  const [slot, setSlot] = useState<number | null>(null)
  const cards = new Map(l.universe.map((c) => [c.token, c]))
  const legal = (picks: string[]) => {
    const cs = picks.map((p) => cards.get(p)!)
    return cs.every(Boolean) && new Set(picks).size === 5 && cs.reduce((a, c) => a + c.cost, 0) <= 90 && cs.some((c) => c.tier === 'fresh') && cs.filter((c) => c.tier === 'mapan').length <= 2
  }
  const options = slot == null ? [] : l.universe
    .filter((c) => !row.picks.includes(c.token) && c.token !== row.bench?.token && legal(row.picks.map((p, i) => (i === slot ? c.token : p))))
    .sort((a, b) => b.liq - a.liq).slice(0, 12)
  const go = useMutation({
    mutationFn: async (token: string) => {
      const { tx } = await api.swapTx(l.id, { player: account!.address, index: slot!, token }, k)
      await send(tx)
      await api.sync(l.id, k)
    },
    onSuccess: () => {
      setSlot(null)
      onDone()
    },
  })
  return (
    <View style={{ backgroundColor: C.deep, borderRadius: 10, padding: 14, marginBottom: 16 }}>
      <T f="display" style={{ fontSize: 22 }}>Your five</T>
      <T style={{ fontSize: 14, color: C.dim, marginBottom: 8 }}>Until the draft closes you can swap a pick. Tap one to see what fits.</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {row.picks.map((p, i) => {
          const c = cards.get(p)
          return (
            <Pressable key={p} onPress={() => setSlot(slot === i ? null : i)} accessibilityRole="button" accessibilityLabel={`Swap ${c?.symbol ?? 'pick'}`}
              style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: slot === i ? C.silk : C.rail }}>
              <T f="bold" style={{ fontSize: 15, color: slot === i ? C.deep : C.chalk }}>{c?.symbol ?? '?'}{i === row.captain ? ' (C)' : ''}</T>
            </Pressable>
          )
        })}
      </View>
      {slot != null ? (
        <View style={{ marginTop: 10, gap: 6 }}>
          <T f="semi" style={{ fontSize: 15, color: C.dim }}>Swap {cards.get(row.picks[slot])?.symbol} for:</T>
          {options.map((c) => (
            <Pressable key={c.token} onPress={() => go.mutate(c.token)} disabled={go.isPending} accessibilityRole="button"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
              <View style={{ width: 4, height: 22, backgroundColor: TIER[c.tier].color }} />
              <T f="display" style={{ flex: 1, fontSize: 19 }}>{c.symbol}</T>
              <T style={{ fontSize: 14, color: C.dim }}>Salary {c.cost}</T>
            </Pressable>
          ))}
          {!options.length ? <T style={{ fontSize: 15, color: C.dim }}>No other token keeps the team legal in this slot.</T> : null}
          {go.isPending ? <T style={{ fontSize: 15, color: C.silk }}>Waiting for your wallet…</T> : null}
          <Err e={go.error} />
        </View>
      ) : null}
    </View>
  )
}

// Leagues with an entry fee: the fee is paid in (devnet) SKR from the player's wallet. The faucet tops it up.
function EntryFee({ fee }: { fee: string }) {
  const { account, connect, signMessages } = useWallet()
  const go = useMutation({
    mutationFn: async () => {
      const player = (account ?? (await connect())).address
      const ts = Date.now()
      return api.faucet({ player, ts, signed: getBase64Decoder().decode(await signMessages(actionMessage('faucet', player, ts))) })
    },
  })
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: C.deep, borderRadius: 10, padding: 12, marginBottom: 14 }}>
      <View style={{ flex: 1 }}>
        <T f="bold" style={{ fontSize: 16 }}>Entry {skr(fee)} devnet SKR</T>
        <T style={{ fontSize: 14, color: C.dim }}>{go.isSuccess ? '100 devnet SKR are in your wallet.' : 'The entry fees are the pot.'}</T>
        <Err e={go.error} />
      </View>
      {go.isSuccess ? null : (
        <Pressable onPress={() => go.mutate()} disabled={go.isPending} accessibilityRole="button" hitSlop={14}>
          <T f="bold" style={{ fontSize: 16, color: C.silk }}>{go.isPending ? 'Sending…' : 'Get 100 SKR'}</T>
        </Pressable>
      )}
    </View>
  )
}

// Write the invite to an NFC tag: tapping a phone on it opens the league (Android dispatches ekor:// tags to Ekor).
function NfcWrite({ link }: { link: string }) {
  const write = useMutation({
    mutationFn: async () => {
      if (!(await NfcManager.isSupported())) throw new Error('This phone has no NFC.')
      await NfcManager.start()
      if (!(await NfcManager.isEnabled())) {
        await NfcManager.goToNfcSetting().catch(() => {})
        throw new Error('NFC is off. Turn it on, then try again.')
      }
      try {
        await NfcManager.requestTechnology(NfcTech.Ndef, { alertMessage: 'Hold a tag to the back of the phone' })
        await NfcManager.ndefHandler.writeNdefMessage(Ndef.encodeMessage([Ndef.uriRecord(link)]))
      } catch {
        throw new Error('Nothing was written. Use a writable NDEF tag and hold it still.')
      } finally {
        await NfcManager.cancelTechnologyRequest().catch(() => {})
      }
    },
  })
  return (
    // While it waits for a tag, a second tap cancels.
    <Pressable onPress={() => (write.isPending ? void NfcManager.cancelTechnologyRequest().catch(() => {}) : write.mutate())} accessibilityRole="button" hitSlop={14} style={{ marginTop: 10 }}>
      <T f="bold" style={{ fontSize: 15, color: C.deep, textDecorationLine: 'underline' }}>
        {write.isSuccess ? 'Written. Tap a phone on the tag to join.' : write.isPending ? 'Hold an NFC tag to the back of the phone. Tap here to cancel.' : 'Write this invite to an NFC tag'}
      </T>
      {write.error ? <T style={{ fontSize: 14, color: C.deep, marginTop: 4 }}>{write.error instanceof Error ? write.error.message : String(write.error)}</T> : null}
    </Pressable>
  )
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`

// A team's picks with what decides their score: liquidity kept since the draft closed, and how many teams share the pick.
function Picks({ tokens, captain, owned }: { tokens: TokenScore[]; captain: number; owned: Board['owned'] }) {
  return (
    <View style={{ marginTop: 8, marginLeft: 48, gap: 6 }}>
      {tokens.map((t, i) => (
        <View key={t.token}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <T f="semi" style={{ fontSize: 16 }}>
              {t.symbol}
              {i === captain ? ', captain' : ''}
            </T>
            <T f="bold" style={{ fontSize: 16, color: t.total >= 0 ? C.chalk : C.loss }}>{t.total.toFixed(1)}</T>
          </View>
          <View style={{ flexDirection: 'row', columnGap: 14 }}>
            <T style={{ fontSize: 14, color: t.kept < 20 ? C.loss : t.kept < 50 ? '#FFB27A' : C.dim }}>
              {t.kept < 20 ? `Rugged, ${t.kept}% liquidity left` : `Liquidity kept ${t.kept}%`}
            </T>
            {owned[t.token] != null ? <T style={{ fontSize: 14, color: C.dim }}>Picked by {owned[t.token]}%</T> : null}
            {owned[t.token] != null && owned[t.token] <= 25 && t.total >= 20 ? <T f="bold" style={{ fontSize: 14, color: C.silk }}>Contrarian</T> : null}
          </View>
        </View>
      ))}
    </View>
  )
}

// The Ekor Index: a benchmark team shown among the standings but never ranked or paid.
function IndexRow({ index, owned }: { index: NonNullable<Board['index']>; owned: Board['owned'] }) {
  const [open, setOpen] = useState(false)
  return (
    <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" style={{ borderBottomWidth: 1, borderColor: C.rail, paddingVertical: 12, paddingLeft: 17, backgroundColor: C.deep }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <T f="black" style={{ width: 48, fontSize: 26, color: C.mute }}>–</T>
        <View style={{ flex: 1 }}>
          <T f="display" style={{ fontSize: 22, color: C.dim }}>Ekor Index</T>
          <T style={{ fontSize: 14, color: C.mute }}>The most liquid legal team. A benchmark, not ranked.</T>
        </View>
        <T f="black" style={{ fontSize: 30, color: C.dim }}>{index.score.toFixed(1)}</T>
      </View>
      {open ? <Picks tokens={index.tokens} captain={index.captain} owned={owned} /> : null}
    </Pressable>
  )
}

function BoardRow({ r, rank, me, prize, owned, vsIndex, drafting, places, leagueId, leagueKey }: { r: Row; rank: number; me: boolean; prize: string | null; owned: Board['owned']; vsIndex: number | null; drafting: boolean; places: number; leagueId: number; leagueKey?: string }) {
  const [open, setOpen] = useState(me)
  const paid = rank <= places && !drafting
  return (
    <Pressable
      onPress={() => setOpen(!open)}
      accessibilityRole="button"
      accessibilityLabel={drafting ? `${me ? 'You' : short(r.player)}, team locked in` : `Rank ${rank}, ${me ? 'you' : short(r.player)}, ${r.score.toFixed(1)} points`}
      style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: C.rail, backgroundColor: me ? '#16503C' : 'transparent' }}
    >
      <View style={{ width: 5, backgroundColor: paid ? C.silk : 'transparent' }} />
      <View style={{ flex: 1, paddingVertical: 12, paddingLeft: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <T f="black" style={{ width: 48, fontSize: 34, lineHeight: 38, color: paid && !drafting ? C.silk : C.dim }}>{drafting ? '·' : rank}</T>
          <View style={{ flex: 1 }}>
            <T f="display" style={{ fontSize: 22 }}>{me ? 'You' : short(r.player)}</T>
            {r.demo ? <T raw style={{ fontSize: 13, color: C.mute }}>{r.demo}</T> : null}
            {prize ? <T f="semi" style={{ fontSize: 14, color: C.silk }}>{ordinal(rank)} pays {prize} SKR</T> : null}
          </View>
          {drafting ? null : <T f="black" style={{ fontSize: 30, color: r.score >= 0 ? C.chalk : C.loss }}>{r.score.toFixed(1)}</T>}
        </View>
        {r.invalid ? <T style={{ fontSize: 15, color: C.loss, marginTop: 4 }}>Team not counted: {r.invalid}</T> : null}
        {vsIndex != null ? (
          <T f="semi" style={{ fontSize: 14, color: vsIndex >= 0 ? C.silk : C.dim, marginLeft: 48 }}>
            {vsIndex >= 0 ? `Beating the Ekor Index by ${vsIndex.toFixed(1)}` : `${Math.abs(vsIndex).toFixed(1)} behind the Ekor Index`}
          </T>
        ) : null}
        {open && r.tokens.length ? <Picks tokens={r.tokens} captain={r.captain} owned={owned} /> : null}
        {open && me && r.tokens.length ? <ScoreChart id={leagueId} k={leagueKey} entry={r.entry} /> : null}
        {open && r.bench ? (
          <T style={{ fontSize: 14, color: r.bench.in ? C.silk : C.dim, marginLeft: 48, marginTop: 6 }}>
            {r.bench.in ? `Bench ${r.bench.symbol} stepped in for ${r.tokens.find((t) => t.token === r.bench!.for)?.symbol ?? 'a rugged pick'}: ${r.bench.total.toFixed(1)} pts` : `Bench ${r.bench.symbol} wasn't needed`}
          </T>
        ) : null}
      </View>
    </Pressable>
  )
}

// Results can be challenged until the dispute window closes: a written reason and a 10-token bond,
// refunded if the oracle upholds it. Claims wait while a challenge is open.
function Dispute({ id, k, d, onDone }: { id: number; k?: string; d: NonNullable<LeagueDetail['dispute']>; onDone: () => void }) {
  const { account, connect } = useWallet()
  const send = useSponsoredTx()
  const [reason, setReason] = useState('')
  const [open, setOpen] = useState(false)
  const go = useMutation({
    mutationFn: async () => {
      const acc = account ?? (await connect())
      const { tx } = await api.challengeTx(id, { player: acc.address, reason }, k)
      return send(tx)
    },
    onSuccess: onDone,
  })
  if (d.challenge && !d.challenge.resolved)
    return <T f="semi" style={{ fontSize: 16, color: C.silk, marginBottom: 14 }}>These results are being challenged. Prizes wait for the oracle's answer, due within 2 days.</T>
  if (Date.now() >= d.until) return null
  return (
    <View style={{ backgroundColor: C.deep, borderRadius: 10, padding: 14, marginBottom: 16 }}>
      <T style={{ fontSize: 15, color: C.dim }}>Results become final in {countdown(d.until)}. Every snapshot behind them is public.</T>
      {open ? (
        <>
          <TextInput value={reason} onChangeText={setReason} multiline maxLength={500} placeholder="What looks wrong? For example: BONK's end price should be the median of these snapshots…"
            placeholderTextColor={C.mute} accessibilityLabel="Why the results are wrong"
            style={{ marginTop: 10, minHeight: 80, backgroundColor: C.turf, borderRadius: 8, padding: 10, color: C.chalk, fontSize: 16, fontFamily: 'BarlowSemiCondensed_500Medium' }} />
          <View style={{ marginTop: 10 }}>
            <Btn label={reason.trim().length < 10 ? 'Say what looks wrong' : 'Challenge, 10 SKR bond'} onPress={() => go.mutate()} busy={go.isPending} disabled={reason.trim().length < 10} />
          </View>
          <T style={{ fontSize: 13, color: C.mute, marginTop: 6 }}>The bond comes back if the oracle agrees, or if it doesn't answer within 2 days.</T>
          <Err e={go.error} />
        </>
      ) : (
        <Pressable onPress={() => setOpen(true)} hitSlop={14} accessibilityRole="button" style={{ marginTop: 6, alignSelf: 'flex-start' }}>
          <T f="bold" style={{ fontSize: 16, color: C.silk }}>Think something's wrong? Challenge the results</T>
        </Pressable>
      )}
    </View>
  )
}

const ago = (ts: number) => {
  const m = Math.round((Date.now() - ts) / 60_000)
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`
}

// League chat for the players in it. Each message is signed by the wallet (the server checks it), so nobody posts as you.
function Chat({ id, k, me }: { id: number; k?: string; me: string }) {
  const { signMessages } = useWallet()
  const [text, setText] = useState('')
  const q = useQuery({ queryKey: ['chat', id], queryFn: () => api.chat(id, k), refetchInterval: 20_000 })
  const say = useMutation({
    mutationFn: async () => {
      const ts = Date.now()
      const t = text.trim()
      const signed = await signMessages(new TextEncoder().encode(`Ekor chat\nleague:${id}\nts:${ts}\n${t}`))
      await api.say(id, { player: me, text: t, ts, signed: getBase64Decoder().decode(signed) }, k)
    },
    onSuccess: () => {
      setText('')
      void q.refetch()
    },
  })
  return (
    <View style={{ marginTop: 22 }}>
      <T f="display" style={{ fontSize: 26, marginBottom: 6 }}>Chat</T>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput value={text} onChangeText={setText} maxLength={280} placeholder="Talk your picks up" placeholderTextColor={C.mute} accessibilityLabel="Message"
          style={{ flex: 1, backgroundColor: C.deep, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, color: C.chalk, fontSize: 16, fontFamily: 'BarlowSemiCondensed_500Medium' }} />
        <Pressable onPress={() => say.mutate()} disabled={!text.trim() || say.isPending} accessibilityRole="button"
          style={{ backgroundColor: text.trim() ? C.silk : C.rail, borderRadius: 8, paddingHorizontal: 16, justifyContent: 'center' }}>
          <T f="bold" style={{ fontSize: 16, color: text.trim() ? C.deep : C.dim }}>{say.isPending ? 'Signing…' : 'Send'}</T>
        </Pressable>
      </View>
      <T style={{ fontSize: 13, color: C.mute, marginTop: 4 }}>Messages are signed by your wallet, so nobody can post as you.</T>
      <Err e={say.error} />
      <View style={{ marginTop: 10, gap: 10 }}>
        {q.data?.map((m, i) => (
          <View key={`${m.ts}-${i}`}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <T f="bold" style={{ fontSize: 15, color: m.player === me ? C.silk : C.chalk }}>{m.player === me ? 'You' : short(m.player)}</T>
              <T style={{ fontSize: 14, color: C.mute }}>{ago(m.ts)}</T>
            </View>
            <T raw style={{ fontSize: 16, lineHeight: 21 }}>{m.text}</T>
          </View>
        ))}
        {q.data && !q.data.length ? <T style={{ fontSize: 15, color: C.dim }}>No messages yet. Say how your five will do.</T> : null}
      </View>
    </View>
  )
}

// Push alerts are opt-in: one signature binds this phone to your wallet's rug and rank alerts.
function PushOptIn({ me }: { me: string }) {
  const { signMessages } = useWallet()
  const on = useQuery({ queryKey: ['push', me], queryFn: () => pushActive(me) })
  const go = useMutation({ mutationFn: () => registerPush(me, signMessages), onSuccess: () => void on.refetch() })
  // Telegram: the wallet signs a one-time link, then the bot chat opens.
  const tg = useMutation({
    mutationFn: async () => {
      const ts = Date.now()
      const signed = await signMessages(new TextEncoder().encode(`Ekor telegram\nplayer:${me}\nts:${ts}`))
      const { url } = await api.telegramLink({ player: me, ts, signed: getBase64Decoder().decode(signed) })
      await Linking.openURL(url)
    },
  })
  const telegram = (
    <Pressable onPress={() => tg.mutate()} disabled={tg.isPending} hitSlop={14} accessibilityRole="button" style={{ alignSelf: 'flex-start', marginTop: 6 }}>
      <T f="bold" style={{ fontSize: 16, color: C.silk }}>{tg.isPending ? 'Waiting for your wallet…' : 'Get alerts on Telegram'}</T>
      <Err e={tg.error} />
    </Pressable>
  )
  if (on.data)
    return (
      <View style={{ marginBottom: 12 }}>
        <T f="semi" style={{ fontSize: 15, color: C.dim }}>Push alerts are on for this phone.</T>
        {telegram}
      </View>
    )
  return (
    <View style={{ marginBottom: 14 }}>
      <Pressable onPress={() => go.mutate()} disabled={go.isPending} hitSlop={14} accessibilityRole="button" style={{ alignSelf: 'flex-start' }}>
        <T f="bold" style={{ fontSize: 16, color: C.silk }}>{go.isPending ? 'Waiting for your wallet…' : 'Get rug alerts on this phone'}</T>
      </Pressable>
      <T style={{ fontSize: 13, color: C.mute }}>Your wallet signs once, so only you can turn alerts on for your team.</T>
      <Err e={go.error} />
      {telegram}
    </View>
  )
}

// The race: every team is a runner on the track, placed by its score. Before the lock they wait in the stalls;
// when the page opens they gallop to where they stand. Yours wears the silk, the Ekor Index runs as a ghost.
const SILKS = ['#F1EEDF', '#FF9466', '#86CCF5', '#C9A2F2', '#7FE0B0', '#F2A2C0', '#D9D3BC']
function Runner({ x, color, label, ghost, delay }: { x: number; color: string; label: string; ghost?: boolean; delay: number }) {
  const v = useRef(new Animated.Value(0)).current
  useEffect(() => { Animated.timing(v, { toValue: x, duration: 1400, delay, useNativeDriver: true }).start() }, [v, x, delay])
  return (
    <Animated.View style={{ position: 'absolute', left: 0, top: 3, transform: [{ translateX: v }] }}>
      <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: ghost ? 'transparent' : color, borderWidth: ghost ? 2 : 0, borderStyle: 'dashed', borderColor: C.dim }}>
        <T raw f="black" style={{ fontSize: 14, color: ghost ? C.dim : C.deep }}>{label}</T>
      </View>
    </Animated.View>
  )
}

function RaceTrack({ rows, mine, index, status, lockTs, endTs, places }: { rows: Row[]; mine: number; index: Board['index'] | null; status: string; lockTs: number; endTs: number; places: number }) {
  const [w, setW] = useState(0)
  const lanes = rows.slice(0, 7).map((r, i) => ({ r, i }))
  if (mine >= 7) lanes.push({ r: rows[mine], i: mine })
  const stalls = status === 'open'
  const scores = [...lanes.map((l) => l.r.score), ...(index ? [index.score] : [])]
  // The track spans the field, not 0 to the leader: last place starts a fifth of the way in, so gaps show.
  const top = Math.max(...scores), low = Math.min(...scores)
  const hi = top > low ? top : low + 1, lo = low - (hi - low) * 0.25
  const run = Math.max(0, w - 34 - 78) // room for the You / Ekor Index labels at the right
  const at = (score: number) => (stalls ? 0 : ((score - lo) / (hi - lo)) * run)
  const day = Math.min(7, Math.max(1, Math.ceil((Date.now() - lockTs) / 86_400_000)))
  if (!lanes.length) return null
  return (
    <View style={{ backgroundColor: C.deep, borderRadius: 14, padding: 14, marginBottom: 18, overflow: 'hidden' }}>
      <T f="display" style={{ fontSize: 24 }}>The race</T>
      {stalls ? <Tote f="semi" style={{ fontSize: 14, color: C.silk, marginBottom: 10 }} until={lockTs} prefix="Under starter's orders. They're off in " />
        : status === 'live' ? <Tote f="semi" style={{ fontSize: 14, color: C.silk, marginBottom: 10 }} until={endTs} prefix={`Day ${day} of 7. Finishes in `} />
        : <T f="semi" style={{ fontSize: 14, color: C.silk, marginBottom: 10 }}>The result</T>}
      <View onLayout={(e) => setW(e.nativeEvent.layout.width)} accessible accessibilityLabel={stalls ? 'All teams are waiting in the stalls' : `You are ${mine >= 0 ? `in place ${mine + 1}` : 'not in this race'}`}>
        {lanes.map(({ r, i }, n) => (
          <View key={r.entry} style={{ height: 34, borderTopWidth: n ? 1 : 0, borderColor: 'rgba(241,238,223,0.10)', backgroundColor: i < places && !stalls ? 'rgba(255,204,51,0.06)' : 'transparent' }}>
            {stalls ? <View style={{ position: 'absolute', left: 31, top: 2, bottom: 2, width: 2, backgroundColor: C.rail }} /> : null}
            <Runner x={at(r.score)} delay={n * 90} color={i === mine ? C.silk : SILKS[parseInt(r.entry.slice(-2), 36) % SILKS.length || 0]} label={String(i + 1)} />
            {i === mine ? <T f="bold" style={{ position: 'absolute', right: 10, top: 8, fontSize: 13, color: C.silk }}>You</T> : null}
          </View>
        ))}
        {index && !stalls ? (
          <View style={{ height: 34, borderTopWidth: 1, borderColor: 'rgba(241,238,223,0.10)' }}>
            <Runner x={at(index.score)} delay={lanes.length * 90} color={C.dim} label="IX" ghost />
            <T f="semi" style={{ position: 'absolute', right: 10, top: 8, fontSize: 13, color: C.dim }}>Ekor Index</T>
          </View>
        ) : null}
        {/* the winning post */}
        <View style={{ position: 'absolute', right: 0, top: -4, bottom: -4, width: 3, backgroundColor: stalls ? C.rail : C.silk, opacity: 0.8 }} />
      </View>
      <T style={{ fontSize: 13, color: C.mute, marginTop: 8 }}>{stalls ? 'Every team starts level. Prices and liquidity are measured from the lock.' : places ? `The leader is at the post. The shaded lanes are in the money (top ${places}).` : 'The leader is at the post.'}</T>
    </View>
  )
}

const Stat = ({ v, k, hot }: { v: string; k: string; hot?: boolean }) => (
  <View style={{ flex: 1 }}>
    <T f="black" style={{ fontSize: 26, lineHeight: 30, color: hot ? C.silk : C.chalk }} numberOfLines={1}>{v}</T>
    <T style={{ fontSize: 14, color: C.dim }}>{k}</T>
  </View>
)

export default function LeagueScreen() {
  const params = useLocalSearchParams<{ id: string; invite?: string; k?: string }>()
  const id = Number(params.id)
  const k = params.k
  const insets = useSafeAreaInsets()
  const { account } = useWallet()
  const send = useSponsoredTx()
  const [showQr, setShowQr] = useState(params.invite === '1') // a freshly created league opens on its QR
  const league = useQuery({ queryKey: ['league', id], queryFn: () => api.league(id, k), refetchInterval: 60_000 })
  const board = useQuery({ queryKey: ['board', id], queryFn: () => api.board(id, k), refetchInterval: 60_000 })
  const status = league.data?.status
  const results = useQuery({ queryKey: ['results', id], queryFn: () => api.results(id, k), enabled: status === 'settled' })

  const rows = board.data?.rows ?? []
  const owned = board.data?.owned ?? {}
  const index = status !== 'open' ? board.data?.index ?? null : null
  const mine = rows.findIndex((r) => r.player === account?.address)
  const myWin = results.data?.winners.find((w) => w.entry === rows[mine]?.entry)

  const claim = useMutation({
    mutationFn: async () => {
      const { tx } = await api.claimTx(id, { entry: rows[mine].entry, player: account!.address }, k)
      return send(tx)
    },
  })

  const l = league.data
  // Prizes pay out once the dispute window has closed and no challenge is open (the program checks the same).
  const claimable = !!l?.dispute && Date.now() >= l.dispute.until && !(l.dispute.challenge && !l.dispute.challenge.resolved)
  const reload = () => Promise.all([league.refetch(), board.refetch()])
  const [locked, setLocked] = useState(false)
  const draft = useDraft(l, () => { feel.locked(); setLocked(true); AccessibilityInfo.announceForAccessibility('Team locked in'); void reload() }, k)
  useEffect(() => {
    if (!locked) return
    const t = setTimeout(() => setLocked(false), 2600)
    return () => clearTimeout(t)
  }, [locked])
  const link = `ekor://league/${id}${k ? `?k=${k}` : ''}`
  useEffect(() => {
    if (l?.private && k) void rememberLeague({ id, k })
  }, [l?.private, id, k])
  const drafting = !!l && status === 'open' && mine < 0 && !draft.enter.isSuccess
  const split = l ? splitFor(l.format, rows.filter((r) => !r.invalid).length) : []
  const prize = (i: number) => (l && l.pot !== '0' && i < split.length && status !== 'open' ? skr(String((BigInt(l.pot) * BigInt(split[i])) / 100n)) : null)
  const clock = !l ? '' : status === 'open' ? '' : status === 'live' ? '' : status === 'ended' ? 'Settling' : 'Final'
  const clockLabel = status === 'open' ? 'until draft closes' : status === 'live' ? 'until week ends' : 'results'
  return (
    <View style={{ flex: 1, backgroundColor: C.turf }}>
    <Turf />
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: drafting ? 16 : insets.bottom + 16, paddingHorizontal: 20 }}
      refreshControl={<RefreshControl refreshing={board.isRefetching} onRefresh={() => void reload()} tintColor={C.silk} />}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={14} accessibilityRole="button">
          <T f="semi" style={{ fontSize: 17, color: C.dim }}>‹ Leagues</T>
        </Pressable>
        {l ? (
          <View style={{ flexDirection: 'row', gap: 20 }}>
            <Pressable onPress={() => setShowQr(!showQr)} hitSlop={14} accessibilityRole="button">
              <T f="bold" style={{ fontSize: 17, color: C.silk }}>{showQr ? 'Hide QR' : 'Invite via QR'}</T>
            </Pressable>
            <Pressable onPress={() => Share.share({ message: mine >= 0 ? `My five long shots in ${l.name} on Ekor: ${API}/s/${l.id}/${rows[mine].entry}${k ? `?k=${k}` : ''}` : `Join my Ekor league "${l.name}": ${link}` })} hitSlop={14} accessibilityRole="button">
              <T f="bold" style={{ fontSize: 17, color: C.silk }}>Share</T>
            </Pressable>
          </View>
        ) : null}
      </View>
      {!l ? (
        <>
          <T style={{ color: C.dim, fontSize: 16 }}>Loading the league…</T>
          <Err e={league.error} />
        </>
      ) : (
        <>
          <T raw f="black" style={{ fontSize: 46, lineHeight: 50 }}>{l.name}</T>
          {l.sponsor ? <T raw f="bold" style={{ fontSize: 16, color: C.silk }}>Pot presented by {l.sponsor}</T> : null}
          {l.seeker ? <T f="semi" style={{ fontSize: 15, color: C.dim }}>Seeker owners only: one entry per Seeker Genesis Token</T> : null}
          <View style={{ flexDirection: 'row', backgroundColor: C.deep, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 14, marginTop: 10, marginBottom: 18, gap: 10 }}>
            {l.pot === '0' && l.entryFee !== '0' ? <Stat v="Fees" k={`entry fees are the pot, ${FORMAT[l.format ?? 'top3'].pays}`} hot /> : l.pot === '0' ? <Stat v="No pot" k={`bragging rights, ${FORMAT[l.format ?? 'top3'].label.toLowerCase()}`} hot /> : <Stat v={`${skr(l.pot)} SKR`} k={`devnet pot, ${FORMAT[l.format ?? 'top3'].pays}`} hot />}
            {status === 'open' || status === 'live' ? (
              <View style={{ flex: 1 }}>
                <Tote f="black" style={{ fontSize: 26, lineHeight: 30 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} until={status === 'open' ? l.lockTs : l.endTs} />
                <T style={{ fontSize: 14, color: C.dim }}>{clockLabel}</T>
              </View>
            ) : <Stat v={clock} k={clockLabel} />}
            <Stat v={String(rows.length)} k={rows.length === 1 ? 'player' : 'players'} />
          </View>
          {showQr ? (
            <View style={{ alignItems: 'center', backgroundColor: C.chalk, borderRadius: 10, padding: 20, marginBottom: 18, alignSelf: 'center' }}>
              <QRCode value={link} size={200} color={C.deep} backgroundColor={C.chalk} />
              <T f="semi" style={{ fontSize: 15, color: C.deep, marginTop: 10 }}>Scan with Ekor to join {l.name}</T>
              <NfcWrite link={link} />
            </View>
          ) : null}

          {drafting ? (
            <>
              {l.entryFee !== '0' ? <EntryFee fee={l.entryFee} /> : null}
              <DraftList d={draft} />
            </>
          ) : (
            <>
              {status === 'open' ? (
                <T f="semi" style={{ fontSize: 17, color: C.silk, marginBottom: 14 }}>Your team is locked in. Scoring starts when the draft closes.</T>
              ) : null}
              {mine >= 0 && account && (status === 'open' || status === 'live') ? <PushOptIn me={account.address} /> : null}
              {mine >= 0 && status === 'open' ? <LateSwap l={l} row={rows[mine]} k={k} onDone={() => void reload()} /> : null}
              {status === 'settled' && l.dispute ? <Dispute id={id} k={k} d={l.dispute} onDone={() => void reload()} /> : null}
              {status === 'settled' && mine >= 0 ? (
                <View style={{ backgroundColor: myWin ? C.silk : C.deep, borderRadius: 6, padding: 20, marginBottom: 18 }}>
                  <T f="semi" style={{ fontSize: 16, color: myWin ? C.deep : C.dim }}>You finished</T>
                  <T f="black" style={{ fontSize: 56, lineHeight: 60, color: myWin ? C.deep : C.chalk }}>#{mine + 1}</T>
                  {myWin ? (
                    <>
                      <T f="bold" style={{ fontSize: 19, color: C.deep, marginBottom: 14 }}>{skr(myWin.amount)} SKR is yours</T>
                      <Pressable
                        onPress={() => claim.mutate()}
                        disabled={claim.isPending || claim.isSuccess || !claimable}
                        accessibilityRole="button"
                        style={{ height: 54, borderRadius: 10, backgroundColor: C.deep, alignItems: 'center', justifyContent: 'center', opacity: claim.isPending ? 0.6 : 1 }}
                      >
                        <T f="bold" style={{ fontSize: 18, color: C.silk }}>{claim.isSuccess ? 'Prize claimed' : claim.isPending ? 'Claiming…' : claimable ? 'Claim prize' : l.dispute?.challenge ? 'Waiting for the challenge' : `Claim opens in ${countdown(l.dispute?.until ?? 0)}`}</T>
                      </Pressable>
                      <T style={{ fontSize: 14, color: C.deep, marginTop: 8 }}>The Ekor program checks your merkle proof onchain and pays you after the dispute window.</T>
                      <Err e={claim.error} />
                    </>
                  ) : (
                    <T style={{ fontSize: 16, color: C.dim, marginTop: 2 }}>Outside the top three this time. A new league opens every week.</T>
                  )}
                </View>
              ) : null}
              <RaceTrack rows={rows} mine={mine} index={index} status={status ?? 'open'} lockTs={l.lockTs} endTs={l.endTs} places={split.length} />
              <T f="display" style={{ fontSize: 26, marginBottom: 4 }}>{status === 'open' ? 'In the draft' : 'Standings'}</T>
              <View style={{ borderTopWidth: 1, borderColor: C.rail }}>
                {rows.map((r, i) => (
                  <View key={r.entry}>
                    {index && r.score < index.score && (i === 0 || rows[i - 1].score >= index.score) ? <IndexRow index={index} owned={owned} /> : null}
                    <BoardRow r={r} rank={i + 1} me={i === mine} prize={prize(i)} owned={owned} vsIndex={i === mine && index ? r.score - index.score : null} drafting={status === 'open'} places={split.length} leagueId={id} leagueKey={k} />
                    {i === split.length - 1 && rows.length > split.length ? (
                      <T f="semi" style={{ fontSize: 14, color: C.silk, paddingVertical: 6, paddingLeft: 17 }}>Prizes stop here</T>
                    ) : null}
                  </View>
                ))}
                {index && rows.every((r) => r.score >= index.score) ? <IndexRow index={index} owned={owned} /> : null}
              </View>
              {mine >= 0 && account ? <Chat id={id} k={k} me={account.address} /> : null}
              {!rows.length ? <T style={{ color: C.dim, fontSize: 16, marginTop: 8 }}>Nobody has entered yet. Share the league to fill it.</T> : null}
              <Err e={board.error} />
            </>
          )}
        </>
      )}
      {drafting ? null : <Attribution center />}
    </ScrollView>
    {drafting ? (
      <View style={{ paddingBottom: insets.bottom + 8, backgroundColor: C.deep }}>
        <DraftBar d={draft} />
      </View>
    ) : null}
    {locked ? (
      // The lock moment: your five go into the stalls.
      <Pressable onPress={() => setLocked(false)} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(10,44,33,0.92)', alignItems: 'center', justifyContent: 'center', padding: 32 }} accessibilityRole="button" accessibilityLabel="Team locked in. Tap to close">
        <Pop style={{ alignItems: 'center' }}>
          <View style={{ backgroundColor: C.silk, borderRadius: 8, paddingHorizontal: 26, paddingVertical: 14, transform: [{ rotate: '-4deg' }] }}>
            <T f="black" style={{ fontSize: 52, lineHeight: 56, color: C.deep }}>Locked in</T>
          </View>
          <T f="display" style={{ fontSize: 26, marginTop: 22, textAlign: 'center' }}>Your five are in the stalls</T>
          <T style={{ fontSize: 16, color: C.dim, marginTop: 6, textAlign: 'center' }}>Written to Solana. The race starts when the draft closes.</T>
        </Pop>
      </Pressable>
    ) : null}
    </View>
  )
}
