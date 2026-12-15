import { createClient } from '@libsql/client'

// SQLite everywhere: a local file in development, Turso (libSQL) in production.
const client = createClient({ url: process.env.TURSO_DATABASE_URL ?? `file:${process.env.DB_PATH ?? 'ekor.db'}`, authToken: process.env.TURSO_AUTH_TOKEN })

// Runs `fn` once and remembers the result, but never a failure: a network blip while an instance starts must not
// poison every later request that instance serves (it did: whole stretches of scheduled ticks failed).
export function once<T>(fn: () => Promise<T>) {
  let p: Promise<T> | null = null
  return () => (p ??= fn().catch((e) => { p = null; throw e }))
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS leagues (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, address TEXT, entry_fee TEXT NOT NULL DEFAULT '0',
  lock_ts INTEGER NOT NULL, end_ts INTEGER NOT NULL, require_sgt INTEGER NOT NULL DEFAULT 0,
  universe TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS entries (
  league_id INTEGER NOT NULL, entry TEXT NOT NULL, player TEXT NOT NULL, picks TEXT NOT NULL, captain INTEGER NOT NULL,
  PRIMARY KEY (league_id, entry)
);
CREATE TABLE IF NOT EXISTS snapshots (
  token TEXT NOT NULL, ts INTEGER NOT NULL, price REAL NOT NULL, liq REAL NOT NULL, PRIMARY KEY (token, ts)
);
CREATE TABLE IF NOT EXISTS invited (
  league_id INTEGER NOT NULL, player TEXT NOT NULL, PRIMARY KEY (league_id, player)
);
CREATE TABLE IF NOT EXISTS challenges (
  league_id INTEGER NOT NULL, player TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat (
  league_id INTEGER NOT NULL, player TEXT NOT NULL, text TEXT NOT NULL, ts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS push_tokens (
  token TEXT PRIMARY KEY, player TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS push_sent (
  player TEXT NOT NULL, league_id INTEGER NOT NULL, what TEXT NOT NULL, PRIMARY KEY (player, league_id, what)
);
CREATE TABLE IF NOT EXISTS faucet (
  player TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tg_codes (
  code TEXT PRIMARY KEY, player TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tg_chats (
  chat TEXT PRIMARY KEY, player TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS badges (
  id INTEGER PRIMARY KEY AUTOINCREMENT, player TEXT NOT NULL, league_id INTEGER NOT NULL, kind TEXT NOT NULL, league_name TEXT NOT NULL,
  mint TEXT, at INTEGER NOT NULL, UNIQUE (player, league_id, kind)
);
CREATE TABLE IF NOT EXISTS rate (
  key TEXT NOT NULL, win INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (key, win)
);
CREATE TABLE IF NOT EXISTS results (
  league_id INTEGER PRIMARY KEY, root TEXT NOT NULL, body TEXT NOT NULL, hash TEXT NOT NULL, tx TEXT
);
`

// Columns added after launch. SQLite has no ADD COLUMN IF NOT EXISTS, so a duplicate-column error just means done.
const MIGRATIONS = [
  "ALTER TABLE leagues ADD COLUMN format TEXT NOT NULL DEFAULT 'top3'",
  'ALTER TABLE leagues ADD COLUMN private INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE leagues ADD COLUMN creator TEXT',
  'ALTER TABLE leagues ADD COLUMN invite TEXT',
  'ALTER TABLE entries ADD COLUMN bench TEXT',
  // One row per signed chat message; duplicates removed first so the index can always be built.
  'DELETE FROM chat WHERE rowid NOT IN (SELECT MIN(rowid) FROM chat GROUP BY league_id, player, ts)',
  'CREATE UNIQUE INDEX IF NOT EXISTS chat_once ON chat (league_id, player, ts)',
  'ALTER TABLE push_tokens ADD COLUMN ip TEXT',
  // Seeker Cup (one entry per Seeker Genesis Token), sponsors, Ekor Pro and API keys for Rug Radar data.
  'ALTER TABLE leagues ADD COLUMN seeker INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE leagues ADD COLUMN sponsor TEXT',
  'CREATE TABLE IF NOT EXISTS seeker_entries (league_id INTEGER NOT NULL, sgt TEXT NOT NULL, player TEXT NOT NULL, PRIMARY KEY (league_id, sgt))',
  'CREATE TABLE IF NOT EXISTS pro (player TEXT PRIMARY KEY, until INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS pro_paid (sig TEXT PRIMARY KEY, player TEXT NOT NULL, at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS api_keys (hash TEXT PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL)',
  // Ekor's own demo wallets: real entries, shown as "Ekor demo" so nobody mistakes them for players.
  'CREATE TABLE IF NOT EXISTS demo_players (player TEXT PRIMARY KEY, label TEXT NOT NULL)',
]
// In order, each on its own: a step that already ran (duplicate column) never blocks the app.
const setup = once(async () => {
  await client.executeMultiple(SCHEMA)
  for (const sql of MIGRATIONS) await client.execute(sql).catch((e) => { if (/fetch failed/.test(String(e?.message))) throw e })
})
// A dropped connection is tried again. Only for work that is safe to repeat: setup and reads.
async function again<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn() } catch (e: any) {
      if (i >= 2 || !/fetch failed|ECONNRESET|socket|timeout/i.test(String(e?.message))) throw e
      await new Promise((r) => setTimeout(r, 400 * (i + 1)))
    }
  }
}

async function all<T>(sql: string, args: (string | number | null)[] = []) {
  await again(setup)
  const go = async () => (await client.execute({ sql, args })).rows.map((r) => ({ ...r })) as T[]
  return /^\s*SELECT/i.test(sql) ? again(go) : go()
}
const run = async (sql: string, args: (string | number | null)[]) => {
  await again(setup)
  await client.execute({ sql, args })
}

export type Format = 'top3' | 'winner' | 'fifty' | 'duel'
export type LeagueRow = { id: number; name: string; address: string | null; entry_fee: string; lock_ts: number; end_ts: number; require_sgt: number; universe: string; created_at: number; format?: Format; private?: number; creator?: string | null; invite?: string | null; seeker?: number; sponsor?: string | null }
export type EntryRow = { league_id: number; entry: string; player: string; picks: string; captain: number; bench?: string | null }
export type ResultRow = { root: string; body: string; hash: string; tx: string | null }
export type Snap = { token: string; ts: number; price: number; liq: number }

export const q = {
  leagues: () => all<LeagueRow>('SELECT * FROM leagues ORDER BY lock_ts DESC'),
  league: async (id: number) => (await all<LeagueRow>('SELECT * FROM leagues WHERE id = ?', [id]))[0],
  addLeague: (l: LeagueRow) =>
    run('INSERT INTO leagues (id, name, address, entry_fee, lock_ts, end_ts, require_sgt, universe, created_at, format, private, creator, invite) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [l.id, l.name, l.address, l.entry_fee, l.lock_ts, l.end_ts, l.require_sgt, l.universe, l.created_at, l.format ?? 'top3', l.private ?? 0, l.creator ?? null, l.invite ?? null]),
  entries: (id: number) => all<EntryRow>('SELECT * FROM entries WHERE league_id = ?', [id]),
  upsertEntry: (e: EntryRow) =>
    run('INSERT OR REPLACE INTO entries (league_id, entry, player, picks, captain, bench) VALUES (?, ?, ?, ?, ?, ?)', [e.league_id, e.entry, e.player, e.picks, e.captain, e.bench ?? null]),
  snaps: async (rows: Snap[]) => {
    await again(setup)
    await client.batch(rows.map((s) => ({ sql: 'INSERT OR IGNORE INTO snapshots (token, ts, price, liq) VALUES (?, ?, ?, ?)', args: [s.token, s.ts, s.price, s.liq] })), 'write')
  },
  // Every snapshot of these tokens in [from, to]; the scorer slices windows from it in memory.
  snapsOf: (tokens: string[], from: number, to: number) =>
    tokens.length
      ? all<Snap>(`SELECT token, ts, price, liq FROM snapshots WHERE token IN (${tokens.map(() => '?').join(',')}) AND ts >= ? AND ts <= ? ORDER BY ts`, [...tokens, from, to])
      : Promise.resolve([] as Snap[]),
  // Players who got an enter transaction for a private league through its invite key.
  invite: (id: number, player: string) => run('INSERT OR IGNORE INTO invited (league_id, player) VALUES (?, ?)', [id, player]),
  invited: async (id: number) => new Set((await all<{ player: string }>('SELECT player FROM invited WHERE league_id = ?', [id])).map((r) => r.player)),
  result: async (id: number) => (await all<ResultRow>('SELECT * FROM results WHERE league_id = ?', [id]))[0],
  addChallengeReason: (id: number, player: string, reason: string) => run('INSERT INTO challenges (league_id, player, reason, at) VALUES (?, ?, ?, ?)', [id, player, reason, Date.now()]),
  replaceResult: (id: number, r: ResultRow) => run('UPDATE results SET root = ?, body = ?, hash = ?, tx = ? WHERE league_id = ?', [r.root, r.body, r.hash, r.tx, id]),
  chat: (id: number) => all<{ player: string; text: string; ts: number }>('SELECT player, text, ts FROM chat WHERE league_id = ? ORDER BY ts DESC LIMIT 50', [id]),
  say: (id: number, player: string, text: string, ts: number) => run('INSERT INTO chat (league_id, player, text, ts) VALUES (?, ?, ?, ?)', [id, player, text, ts]),
  lastSaidAt: async (id: number, player: string) => (await all<{ ts: number | null }>('SELECT MAX(ts) AS ts FROM chat WHERE league_id = ? AND player = ?', [id, player]))[0]?.ts ?? 0,
  // Registrations are signed by the wallet, so keeping only its newest five devices is safe to do on insert.
  // Invalid tokens are deleted on their first failed send.
  pushToken: async (token: string, player: string) => {
    await run('INSERT OR REPLACE INTO push_tokens (token, player, at) VALUES (?, ?, ?)', [token, player, Date.now()])
    await run('DELETE FROM push_tokens WHERE player = ? AND token NOT IN (SELECT token FROM push_tokens WHERE player = ? ORDER BY at DESC LIMIT 5)', [player, player])
  },
  dropPushToken: (token: string) => run('DELETE FROM push_tokens WHERE token = ?', [token]),
  pushTokens: () => all<{ token: string; player: string }>('SELECT token, player FROM push_tokens'),
  // Each alert goes out once per player and league; `what` names it (drain:<token>, rank:<n>, settled).
  pushOnce: async (player: string, league: number, what: string) => {
    const before = await all('SELECT 1 FROM push_sent WHERE player = ? AND league_id = ? AND what = ?', [player, league, what])
    if (before.length) return false
    await run('INSERT OR IGNORE INTO push_sent (player, league_id, what) VALUES (?, ?, ?)', [player, league, what])
    return true
  },
  faucetSince: async (since: number, player?: string) => Number((await all<{ n: number }>(`SELECT COUNT(*) AS n FROM faucet WHERE at > ?${player ? ' AND player = ?' : ''}`, player ? [since, player] : [since]))[0]?.n ?? 0),
  faucet: (player: string) => run('INSERT INTO faucet (player, at) VALUES (?, ?)', [player, Date.now()]),
  tgCode: (code: string, player: string) => run('INSERT INTO tg_codes (code, player, at) VALUES (?, ?, ?)', [code, player, Date.now()]),
  // One-time: a code is deleted when used, and expires after 15 minutes.
  tgUseCode: async (code: string) => {
    const r = (await all<{ player: string; at: number }>('SELECT player, at FROM tg_codes WHERE code = ?', [code]))[0]
    await run('DELETE FROM tg_codes WHERE code = ?', [code])
    return r && Date.now() - r.at < 15 * 60_000 ? r.player : null
  },
  tgLink: (chat: string, player: string) => run('INSERT OR REPLACE INTO tg_chats (chat, player, at) VALUES (?, ?, ?)', [chat, player, Date.now()]),
  tgUnlink: (chat: string) => run('DELETE FROM tg_chats WHERE chat = ?', [chat]),
  tgChats: () => all<{ chat: string; player: string }>('SELECT chat, player FROM tg_chats'),
  // A badge row is claimed before its NFT is minted (unique per player, league and kind), so it mints once.
  claimBadge: async (player: string, league: number, kind: string, leagueName: string) => {
    await run('INSERT OR IGNORE INTO badges (player, league_id, kind, league_name, at) VALUES (?, ?, ?, ?, ?)', [player, league, kind, leagueName, Date.now()])
    return (await all<{ id: number; mint: string | null }>('SELECT id, mint FROM badges WHERE player = ? AND league_id = ? AND kind = ?', [player, league, kind]))[0]
  },
  setBadgeMint: (id: number, mint: string) => run('UPDATE badges SET mint = ? WHERE id = ?', [mint, id]),
  badge: async (id: number) => (await all<{ id: number; player: string; league_id: number; kind: string; league_name: string; mint: string | null }>('SELECT * FROM badges WHERE id = ?', [id]))[0],
  badgesOf: (player: string) => all<{ id: number; league_id: number; kind: string; league_name: string; mint: string | null }>('SELECT id, league_id, kind, league_name, mint FROM badges WHERE player = ? ORDER BY at DESC', [player]),
  // Rate limits shared by every server instance: count one hit in the current window, atomically.
  hit: async (key: string, windowMs: number) => {
    const win = Math.floor(Date.now() / windowMs)
    const r = await all<{ n: number }>('INSERT INTO rate (key, win, n) VALUES (?, ?, 1) ON CONFLICT (key, win) DO UPDATE SET n = n + 1 RETURNING n', [key, win])
    return Number(r[0]?.n ?? 1)
  },
  // One entry per SGT in a Seeker Cup: the first wallet to claim an SGT keeps it for that league.
  claimSeeker: async (league: number, sgt: string, player: string) => {
    await run('INSERT OR IGNORE INTO seeker_entries (league_id, sgt, player) VALUES (?, ?, ?)', [league, sgt, player])
    return (await all<{ player: string }>('SELECT player FROM seeker_entries WHERE league_id = ? AND sgt = ?', [league, sgt]))[0]?.player === player
  },
  setSeeker: (id: number) => run('UPDATE leagues SET seeker = 1 WHERE id = ?', [id]),
  proPlayers: async () => new Set((await all<{ player: string }>('SELECT player FROM pro WHERE until > ?', [Date.now()])).map((r) => r.player)),
  seekerPlayers: async (league: number) => new Set((await all<{ player: string }>('SELECT player FROM seeker_entries WHERE league_id = ?', [league])).map((r) => r.player)),
  demoPlayers: async () => new Map((await all<{ player: string; label: string }>('SELECT player, label FROM demo_players')).map((r) => [r.player, r.label])),
  addDemoPlayer: (player: string, label: string) => run('INSERT OR REPLACE INTO demo_players (player, label) VALUES (?, ?)', [player, label]),
  setSponsor: (id: number, name: string | null) => run('UPDATE leagues SET sponsor = ? WHERE id = ?', [name, id]),
  proUntil: async (player: string) => Number((await all<{ until: number }>('SELECT until FROM pro WHERE player = ?', [player]))[0]?.until ?? 0),
  // A payment counts once (its signature is the key); each adds `days` from today or from the current end.
  addPro: async (sig: string, player: string, days: number) => {
    const fresh = await all<{ sig: string }>('INSERT OR IGNORE INTO pro_paid (sig, player, at) VALUES (?, ?, ?) RETURNING sig', [sig, player, Date.now()])
    if (!fresh.length) return false
    const from = Math.max(Date.now(), Number((await all<{ until: number }>('SELECT until FROM pro WHERE player = ?', [player]))[0]?.until ?? 0))
    await run('INSERT INTO pro (player, until) VALUES (?, ?) ON CONFLICT (player) DO UPDATE SET until = excluded.until', [player, from + days * 86_400_000])
    return true
  },
  addApiKey: (hash: string, name: string) => run('INSERT INTO api_keys (hash, name, at) VALUES (?, ?, ?)', [hash, name, Date.now()]),
  apiKey: async (hash: string) => (await all<{ name: string }>('SELECT name FROM api_keys WHERE hash = ?', [hash]))[0] ?? null,
  history: (token: string, from: number) => all<Snap>('SELECT token, ts, price, liq FROM snapshots WHERE token = ? AND ts >= ? ORDER BY ts', [token, from]),
  addResult: (id: number, r: ResultRow) => run('INSERT INTO results (league_id, root, body, hash, tx) VALUES (?, ?, ?, ?, ?)', [id, r.root, r.body, r.hash, r.tx]),
}
