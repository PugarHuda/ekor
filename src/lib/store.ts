import AsyncStorage from '@react-native-async-storage/async-storage'

// What the widget and the background task follow: the latest league this phone entered.
// alerted: tokens we already warned about, so a draining pool alerts once.
export type Followed = { leagueId: number; player: string; lastRank?: number; alerted?: string[] }
const KEY = 'ekor:followed'

export const getFollowed = async (): Promise<Followed | null> => JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null')
export const setFollowed = (f: Followed) => AsyncStorage.setItem(KEY, JSON.stringify(f))
