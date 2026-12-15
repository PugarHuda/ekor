import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Notifications from 'expo-notifications'
import { api } from './api'

const KEY = 'ekor:push'

// Registers this phone's FCM token for the wallet it plays with, so rug and rank alerts arrive even when
// Android delays background tasks. Fails quietly: the local background alerts remain as a fallback.
export async function registerPush(player: string) {
  try {
    await Notifications.setNotificationChannelAsync('default', { name: 'Ekor alerts', importance: Notifications.AndroidImportance.HIGH })
    const { granted } = await Notifications.requestPermissionsAsync()
    if (!granted) return false
    const { data } = await Notifications.getDevicePushTokenAsync()
    const r = await api.registerPush(player, String(data))
    await AsyncStorage.setItem(KEY, r.push ? player : '')
    return r.push
  } catch {
    return false
  }
}

// True when the server pushes this player's alerts, so the background task doesn't repeat them.
export const pushActive = async (player: string) => (await AsyncStorage.getItem(KEY)) === player
