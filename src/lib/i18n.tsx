import AsyncStorage from '@react-native-async-storage/async-storage'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

// English by default; Bahasa Indonesia on request. The text component (T) translates whole strings it renders,
// so screens don't change: exact phrases from ID, and a few patterns for text with numbers in it.
export type Lang = 'en' | 'id'
const KEY = 'ekor:lang'

const ID: Record<string, string> = {
  // home
  'Draft five long-tail Solana tokens. The ones still standing after seven days win the pot.': 'Pilih lima token long-tail Solana. Yang masih bertahan setelah tujuh hari memenangkan pot.',
  'Connect wallet': 'Hubungkan wallet',
  'Ekor pays the network fees, so an empty wallet can play.': 'Ekor membayar biaya jaringan, jadi wallet kosong pun bisa main.',
  'Disconnect': 'Putuskan',
  'No Seeker Genesis Token in this wallet': 'Tidak ada Seeker Genesis Token di wallet ini',
  'Checking for a Seeker Genesis Token…': 'Mengecek Seeker Genesis Token…',
  'Draft open': 'Draft dibuka',
  'Running now': 'Sedang berjalan',
  'Settling': 'Menghitung hasil',
  'Settled': 'Selesai',
  'Free entry': 'Gratis',
  'Free entry, devnet': 'Gratis, devnet',
  'The top three split the pot 60/30/10': 'Tiga besar berbagi pot 60/30/10',
  'Draft your five': 'Pilih lima tokenmu',
  'See the standings': 'Lihat klasemen',
  'Rug Radar': 'Rug Radar',
  'Which long-tail tokens are losing their liquidity right now': 'Token long-tail mana yang sedang kehilangan likuiditas',
  'How to play': 'Cara bermain',
  'Scan an invite or check any token': 'Pindai undangan atau cek token apa pun',
  'Your record': 'Rekormu',
  'Leagues with friends': 'Liga bersama teman',
  'Create one': 'Buat liga',
  'Start a private league, or a head-to-head duel, and invite friends with a QR code.': 'Buat liga privat atau duel satu lawan satu, lalu undang teman dengan kode QR.',
  'Bahasa Indonesia': 'English',
  // how to play
  'Draft five long shots': 'Pilih lima kuda hitam',
  'Survive the week': 'Bertahan seminggu',
  'Captain and bench': 'Kapten dan cadangan',
  'Beat the Index, win the pot': 'Kalahkan Index, menangkan pot',
  "Let's play": 'Ayo main',
  'A weekly fantasy league for long-tail Solana tokens. Four things to know.': 'Liga fantasi mingguan untuk token long-tail Solana. Empat hal yang perlu diketahui.',
  'Pick five tokens from this week’s pool under a 90 salary cap. Deeper, busier pools cost more.': 'Pilih lima token dari pool minggu ini dengan batas gaji 90. Pool yang lebih dalam dan ramai lebih mahal.',
  'For seven days CoinGecko data is snapshotted every 15 minutes. A token scores on its price return, capped, and on how much of its liquidity stayed. Under 20% left counts as a rug: minus 60.': 'Selama tujuh hari data CoinGecko dicatat tiap 15 menit. Skor token dari kenaikan harga (dibatasi) dan seberapa banyak likuiditasnya bertahan. Sisa di bawah 20% dihitung rug: minus 60.',
  'Your captain scores double. Add an optional bench pick with salary 12 or less: it steps in for the first of your five that gets rugged.': 'Skor kapten dikali dua. Tambahkan cadangan opsional bergaji 12 ke bawah: ia menggantikan pilihan pertama yang kena rug.',
  'The Ekor Index is the most liquid team the rules allow, shown as a benchmark. The top three split the pot 60/30/10, paid by a Solana program. Every snapshot is public, and anyone can challenge the results.': 'Ekor Index adalah tim paling likuid yang diizinkan aturan, sebagai pembanding. Tiga besar berbagi pot 60/30/10, dibayar program Solana. Semua snapshot publik, dan siapa pun bisa menggugat hasilnya.',
  'Runs on Solana devnet. Ekor pays the network fees.': 'Berjalan di Solana devnet. Ekor membayar biaya jaringan.',
  'pool under a week old, at least one': 'pool berumur di bawah seminggu, minimal satu',
  'everything in between': 'di antaranya',
  'FDV over $50M, at most two': 'FDV di atas $50 juta, maksimal dua',
  // league and draft
  '‹ Leagues': '‹ Liga',
  'Invite via QR': 'Undang lewat QR',
  'Hide QR': 'Sembunyikan QR',
  'Share': 'Bagikan',
  'All': 'Semua',
  'Fresh': 'Baru',
  'Mid': 'Menengah',
  'Established': 'Mapan',
  'Check token safety': 'Cek keamanan token',
  'Hide details': 'Sembunyikan detail',
  'Your five': 'Lima pilihanmu',
  'Lock team & enter': 'Kunci tim & masuk',
  'Your picks are written to Solana. Ekor pays the network fee.': 'Pilihanmu ditulis ke Solana. Ekor membayar biaya jaringan.',
  'Tap a pick to make it your captain. The captain scores double.': 'Ketuk pilihan untuk menjadikannya kapten. Skor kapten dikali dua.',
  'Your team is locked in. Scoring starts when the draft closes.': 'Timmu sudah terkunci. Skor mulai dihitung saat draft ditutup.',
  'In the draft': 'Dalam draft',
  'Standings': 'Klasemen',
  'Prizes stop here': 'Batas juara',
  'Chat': 'Obrolan',
  'Send': 'Kirim',
  'Get rug alerts on this phone': 'Dapatkan peringatan rug di HP ini',
  'Get alerts on Telegram': 'Dapatkan peringatan di Telegram',
  'Price, last 7 days': 'Harga, 7 hari terakhir',
  'Mint authority revoked': 'Mint authority dicabut',
  'Freeze authority revoked': 'Freeze authority dicabut',
  'Claim prize': 'Klaim hadiah',
  'until draft closes': 'sampai draft ditutup',
  'until week ends': 'sampai minggu berakhir',
  'players': 'pemain',
  'player': 'pemain',
  'liquidity kept': 'likuiditas bertahan',
  'Hall of survivors': 'Daftar yang bertahan',
  'New league': 'Liga baru',
  'Create league': 'Buat liga',
  'Name your league': 'Beri nama liga',
  'Draft closes in': 'Draft ditutup dalam',
  'Race ends in': 'Balapan selesai dalam',
  'Watch the race': 'Tonton balapannya',
  'The race': 'Balapan',
  'The result': 'Hasil akhir',
  'You': 'Kamu',
  'Ekor Index': 'Ekor Index',
  'Every team starts level. Prices and liquidity are measured from the lock.': 'Semua tim mulai sejajar. Harga dan likuiditas diukur sejak kunci.',
  'The leader is at the post.': 'Pemimpin ada di garis finis.',
  'Locked in': 'Terkunci',
  'Your five are in the stalls': 'Kelimamu sudah di pintu start',
  'Written to Solana. The race starts when the draft closes.': 'Tercatat di Solana. Balapan mulai saat draft ditutup.',
  'Fees': 'Biaya masuk',
  'Ekor Pro': 'Ekor Pro',
  'Get Ekor Pro': 'Ambil Ekor Pro',
  'Rug alerts at 25% liquidity lost, not 50%': 'Peringatan rug saat likuiditas turun 25%, bukan 50%',
  'Ten private leagues a day, not one': 'Sepuluh liga privat sehari, bukan satu',
  'Seeker owners only: one entry per Seeker Genesis Token': 'Khusus pemilik Seeker: satu entry per Seeker Genesis Token',
  'No pot': 'Tanpa pot',
  'Final': 'Final',
  'results': 'hasil',
  'Loading the league…': 'Memuat liga…',
}

const PATTERNS: [RegExp, string][] = [
  [/^Locks in (.+)$/, 'Terkunci dalam $1'],
  [/^Ends in (.+)$/, 'Berakhir dalam $1'],
  [/^(\d+) players?$/, '$1 pemain'],
  [/^Pick (\d+) more$/, 'Pilih $1 lagi'],
  [/^(\d+) of (\d+) salary$/, '$1 dari $2 gaji'],
  [/^Liquidity kept (\d+)%$/, 'Likuiditas bertahan $1%'],
  [/^Liquidity (.+)$/, 'Likuiditas $1'],
  [/^Volume (.+)$/, 'Volume $1'],
  [/^(\d+) tokens in the draft pool$/, '$1 token di draft pool'],
  [/^Picked by (\d+)%$/, 'Dipilih $1%'],
  [/^Liquidity kept (\d+)%$/, 'Likuiditas bertahan $1%'],
  [/^Under a day old$/, 'Di bawah sehari'],
  [/^(\d+) days? old$/, '$1 hari'],
  [/^devnet pot, (.+)$/, 'pot devnet, $1'],
  [/^Under starter's orders\. They're off in (.+)$/, 'Bersiap di pintu start. Berangkat dalam $1'],
  [/^Day (\d) of 7\. Finishes in (.+)$/, 'Hari $1 dari 7. Selesai dalam $2'],
  [/^The leader is at the post\. The shaded lanes are in the money \(top (\d+)\)\.$/, 'Pemimpin ada di garis finis. Lajur yang diarsir dapat hadiah (top $1).'],
  [/^entry fees are the pot, (.+)$/, 'biaya masuk jadi pot, $1'],
  [/^bragging rights, (.+)$/, 'demi gengsi, $1'],
  [/^Entry (.+) devnet SKR$/, 'Masuk $1 SKR devnet'],
  [/^Rugged, (\d+)% liquidity left$/, 'Kena rug, likuiditas tersisa $1%'],
]

export function translate(s: string, lang: Lang) {
  if (lang === 'en') return s
  if (Object.prototype.hasOwnProperty.call(ID, s)) return ID[s] // own keys only: user text like 'constructor' stays text
  for (const [re, to] of PATTERNS) if (re.test(s)) return s.replace(re, to)
  return s
}

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: 'en', setLang: () => {} })
export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, set] = useState<Lang>('en')
  useEffect(() => {
    void AsyncStorage.getItem(KEY).then((v) => v === 'id' && set('id'))
  }, [])
  const setLang = (l: Lang) => {
    set(l)
    void AsyncStorage.setItem(KEY, l)
  }
  return <Ctx.Provider value={{ lang, setLang }}>{children}</Ctx.Provider>
}
export const useLang = () => useContext(Ctx)
