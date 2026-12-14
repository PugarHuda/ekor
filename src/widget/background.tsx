import * as BackgroundTask from 'expo-background-task'
import * as Notifications from 'expo-notifications'
import * as TaskManager from 'expo-task-manager'
import { requestWidgetUpdate } from 'react-native-android-widget'
import { getFollowed, setFollowed } from '../lib/store'
import { EkorWidget, loadSnapshot } from './handler'

// No push server: Android wakes this task about every 15 minutes, it refreshes the widget and
// posts a local notification when the player's rank moves.
const TASK = 'ekor-refresh'

export async function refresh() {
  const s = await loadSnapshot()
  await requestWidgetUpdate({ widgetName: 'Ekor', renderWidget: () => <EkorWidget s={s} /> })
  const f = await getFollowed()
  if (!s || !f || s.rank < 1) return
  if (f.lastRank && f.lastRank !== s.rank && s.status === 'live') {
    const up = s.rank < f.lastRank
    await Notifications.scheduleNotificationAsync({
      content: {
        title: up ? `Naik ke #${s.rank}!` : `Turun ke #${s.rank}`,
        body: `${s.league}: ${s.score.toFixed(1)} poin. Pemimpin ${s.leader.toFixed(1)}.`,
      },
      trigger: null,
    })
  }
  if (s.status === 'settled' && f.lastRank !== -1) {
    await Notifications.scheduleNotificationAsync({
      content: { title: 'Liga selesai', body: `${s.league}: kamu finis #${s.rank}. Buka Ekor untuk klaim hadiah.` },
      trigger: null,
    })
    return setFollowed({ ...f, lastRank: -1 })
  }
  if (f.lastRank !== -1) await setFollowed({ ...f, lastRank: s.rank })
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
