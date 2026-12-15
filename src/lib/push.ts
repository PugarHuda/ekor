import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Notifications from 'expo-notifications'
import { getBase64Decoder } from '@solana/kit'
import { api } from './api'

const KEY = 'ekor:push'

// Registers this phone's FCM token for the wallet it plays with, so rug and rank alerts arrive even when
// Android delays background tasks. Throws on failure; the local background alerts remain as a fallback.
// sign: the wallet's signMessages. Registration is signed so nobody else can bind a phone to your alerts.
export async function registerPush(player: string, sign: (m: Uint8Array) => Promise<Uint8Array>) {
  await Notifications.setNotificationChannelAsync('default', { name: 'Ekor alerts', importance: Notifications.AndroidImportance.HIGH })
  const { granted } = await Notifications.requestPermissionsAsync()
  if (!granted) return false
  const { data } = await Notifications.getDevicePushTokenAsync()
  const token = String(data)
  const ts = Date.now()
  const signed = await sign(new TextEncoder().encode(`Ekor push\nplayer:${player}\nts:${ts}\n${token}`))
  const r = await api.registerPush({ player, token, ts, signed: getBase64Decoder().decode(signed) })
  await AsyncStorage.setItem(KEY, r.push ? player : '')
  return r.push
}

// True when the server pushes this player's alerts, so the background task doesn't repeat them.
export const pushActive = async (player: string) => (await AsyncStorage.getItem(KEY)) === player
