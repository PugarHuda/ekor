import { FlexWidget, TextWidget, type WidgetTaskHandlerProps } from 'react-native-android-widget'
import { api } from '../lib/api'
import { getFollowed } from '../lib/store'

export type Snapshot = { league: string; status: string; rank: number; of: number; score: number; leader: number } | null

export async function loadSnapshot(): Promise<Snapshot> {
  const f = await getFollowed()
  if (!f) return null
  const [l, b] = await Promise.all([api.league(f.leagueId), api.board(f.leagueId)])
  const i = b.rows.findIndex((r) => r.player === f.player)
  return { league: l.name, status: b.status, rank: i + 1, of: b.rows.length, score: b.rows[i]?.score ?? 0, leader: b.rows[0]?.score ?? 0 }
}

const LABEL: Record<string, string> = { open: 'Draft dibuka', live: 'LIVE', ended: 'Menunggu hasil', settled: 'Selesai' }

export function EkorWidget({ s }: { s: Snapshot }) {
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{ height: 'match_parent', width: 'match_parent', backgroundColor: '#0B0F0C', borderRadius: 20, padding: 16, justifyContent: 'space-between' }}
    >
      <FlexWidget style={{ flexDirection: 'row', justifyContent: 'space-between', width: 'match_parent' }}>
        <TextWidget text="EKOR" style={{ fontSize: 14, color: '#B6F36B', fontWeight: '800', letterSpacing: 2 }} />
        <TextWidget text={s ? LABEL[s.status] ?? s.status : ''} style={{ fontSize: 12, color: '#8A968D' }} />
      </FlexWidget>
      {s && s.rank > 0 ? (
        <FlexWidget style={{ width: 'match_parent' }}>
          <TextWidget text={`#${s.rank} dari ${s.of}`} style={{ fontSize: 30, color: '#F2F5F0', fontWeight: '800' }} />
          <TextWidget
            text={`${s.score.toFixed(1)} poin · pemimpin ${s.leader.toFixed(1)} · ${s.league}`}
            style={{ fontSize: 13, color: '#8A968D' }}
            maxLines={1}
          />
        </FlexWidget>
      ) : (
        <TextWidget text="Belum ikut liga. Ketuk untuk draft 5 token." style={{ fontSize: 15, color: '#F2F5F0' }} />
      )}
      <TextWidget text="Data: CoinGecko" style={{ fontSize: 10, color: '#59635B' }} />
    </FlexWidget>
  )
}

export async function widgetTaskHandler({ widgetAction, renderWidget }: WidgetTaskHandlerProps) {
  if (widgetAction === 'WIDGET_DELETED') return
  renderWidget(<EkorWidget s={await loadSnapshot().catch(() => null)} />)
}
