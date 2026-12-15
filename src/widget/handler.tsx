import { FlexWidget, TextWidget, type WidgetTaskHandlerProps } from 'react-native-android-widget'
import { api } from '../lib/api'
import { getFollowed } from '../lib/store'

export type Snapshot = {
  league: string; status: string; rank: number; of: number; score: number; leader: number; index: number | null
  picks: { token: string; symbol: string; kept: number; total: number }[]
} | null

export async function loadSnapshot(): Promise<Snapshot> {
  const f = await getFollowed()
  if (!f) return null
  const [l, b] = await Promise.all([api.league(f.leagueId, f.k), api.board(f.leagueId, f.k)])
  const i = b.rows.findIndex((r) => r.player === f.player)
  const mine = b.rows[i]?.tokens ?? []
  return { league: l.name, status: b.status, rank: i + 1, of: b.rows.length, score: b.rows[i]?.score ?? 0, leader: b.rows[0]?.score ?? 0, index: b.index?.score ?? null, picks: mine.map((t) => ({ token: t.token, symbol: t.symbol, kept: t.kept, total: t.total })) }
}

const LABEL: Record<string, string> = { open: 'Draft open', live: 'Live', ended: 'Settling', settled: 'Settled' }

export function EkorWidget({ s }: { s: Snapshot }) {
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{ height: 'match_parent', width: 'match_parent', backgroundColor: '#0F3D2E', borderRadius: 20, padding: 16, justifyContent: 'space-between' }}
    >
      <FlexWidget style={{ flexDirection: 'row', justifyContent: 'space-between', width: 'match_parent' }}>
        <TextWidget text="ekor" style={{ fontSize: 16, color: '#FFCC33', fontWeight: '800' }} />
        <TextWidget text={s ? LABEL[s.status] ?? s.status : ''} style={{ fontSize: 12, color: '#A3C4B4' }} />
      </FlexWidget>
      {s && s.rank > 0 ? (
        <FlexWidget style={{ width: 'match_parent' }}>
          <TextWidget text={`#${s.rank} of ${s.of}`} style={{ fontSize: 30, color: '#F1EEDF', fontWeight: '800' }} />
          <TextWidget
            text={`${s.score.toFixed(1)} pts, leader ${s.leader.toFixed(1)}${s.index != null ? `, ${s.score >= s.index ? '+' : ''}${(s.score - s.index).toFixed(1)} vs Index` : ''}`}
            style={{ fontSize: 13, color: '#A3C4B4' }}
            maxLines={1}
          />
          {s.status === 'live' && s.picks.some((p) => p.kept < 50) ? (
            <TextWidget text={`${s.picks.filter((p) => p.kept < 50).length} of your picks draining`} style={{ fontSize: 13, color: '#FF7A66' }} maxLines={1} />
          ) : null}
        </FlexWidget>
      ) : (
        <TextWidget text="Not in a league yet. Tap to draft 5 tokens." style={{ fontSize: 15, color: '#F1EEDF' }} />
      )}
      <TextWidget text="Powered by CoinGecko API" style={{ fontSize: 10, color: '#7FAA95' }} />
    </FlexWidget>
  )
}

export async function widgetTaskHandler({ widgetAction, renderWidget }: WidgetTaskHandlerProps) {
  if (widgetAction === 'WIDGET_DELETED') return
  renderWidget(<EkorWidget s={await loadSnapshot().catch(() => null)} />)
}
