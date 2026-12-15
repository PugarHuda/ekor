import AsyncStorage from '@react-native-async-storage/async-storage'

// What the widget and the background task follow: the latest league this phone entered.
// alerted: tokens we already warned about, so a draining pool alerts once.
export type Followed = { leagueId: number; player: string; lastRank?: number; alerted?: string[]; k?: string }
const KEY = 'ekor:followed'

export const getFollowed = async (): Promise<Followed | null> => JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null')
export const setFollowed = (f: Followed) => AsyncStorage.setItem(KEY, JSON.stringify(f))

// Private leagues this phone has opened, with their invite keys: the server never lists them.
export type Mine = { id: number; k: string }
const MINE = 'ekor:private'
export const getMine = async (): Promise<Mine[]> => JSON.parse((await AsyncStorage.getItem(MINE)) ?? '[]')
export async function rememberLeague(m: Mine) {
  const all = (await getMine()).filter((x) => x.id !== m.id)
  await AsyncStorage.setItem(MINE, JSON.stringify([m, ...all].slice(0, 30)))
}
