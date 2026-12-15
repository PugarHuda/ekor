import * as BackgroundTask from 'expo-background-task'
import * as Notifications from 'expo-notifications'
import * as TaskManager from 'expo-task-manager'
import { requestWidgetUpdate } from 'react-native-android-widget'
import { getFollowed, setFollowed } from '../lib/store'
import { pushActive } from '../lib/push'
import { EkorWidget, loadSnapshot } from './handler'

// No push server: Android wakes this task about every 15 minutes, it refreshes the widget and
// posts a local notification when the player's rank moves or one of their picks loses liquidity.
const TASK = 'ekor-refresh'

export async function refresh() {
  const s = await loadSnapshot()
  await requestWidgetUpdate({ widgetName: 'Ekor', renderWidget: () => <EkorWidget s={s} /> })
  const f = await getFollowed()
  if (!s || !f || s.rank < 1) return
  if (await pushActive(f.player)) return // the server pushes this player's alerts
  // Rug alert: a pick whose pool has lost half its liquidity since the draft closed. Once per token.
  const draining = s.status === 'live' ? s.picks.filter((p) => p.kept < 50 && !f.alerted?.includes(p.token)) : []
  for (const p of draining)
    await Notifications.scheduleNotificationAsync({
      content: {
        title: `${p.symbol} lost ${100 - p.kept}% of its liquidity`,
        body: p.kept < 20 ? `It now counts as a rug: ${p.total.toFixed(1)} pts for your team.` : `Below 20% it counts as a rug and costs 60 points. It scores ${p.total.toFixed(1)} now.`,
      },
      trigger: null,
    })
  if (draining.length) Object.assign(f, { alerted: [...(f.alerted ?? []), ...draining.map((p) => p.token)] })
  if (f.lastRank && f.lastRank !== s.rank && s.status === 'live') {
    const up = s.rank < f.lastRank
    await Notifications.scheduleNotificationAsync({
      content: {
        title: up ? `Up to #${s.rank}!` : `Down to #${s.rank}`,
        body: `${s.league}: ${s.score.toFixed(1)} pts. Leader ${s.leader.toFixed(1)}.`,
      },
      trigger: null,
    })
  }
  if (s.status === 'settled' && f.lastRank !== -1) {
    await Notifications.scheduleNotificationAsync({
      content: { title: 'League settled', body: `${s.league}: you finished #${s.rank}. Open Ekor to claim your prize.` },
      trigger: null,
    })
    return setFollowed({ ...f, lastRank: -1 })
  }
  if (f.lastRank !== -1) await setFollowed({ ...f, lastRank: s.rank })
  else if (draining.length) await setFollowed(f)
}

TaskManager.defineTask(TASK, async () => {
  try {
    await refresh()
    return BackgroundTask.BackgroundTaskResult.Success
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed
  }
})

export async function startBackground() {
  await Notifications.requestPermissionsAsync()
  if (!(await TaskManager.isTaskRegisteredAsync(TASK))) await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 })
}
