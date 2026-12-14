import { DatabaseSync } from 'node:sqlite'

// ponytail: one SQLite file on the server's disk. Fine for one instance; move to Postgres if it scales out.
export const db = new DatabaseSync(process.env.DB_PATH ?? 'ekor.db')
db.exec(`
PRAGMA journal_mode = WAL;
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
CREATE TABLE IF NOT EXISTS results (
  league_id INTEGER PRIMARY KEY, root TEXT NOT NULL, body TEXT NOT NULL, hash TEXT NOT NULL, tx TEXT
);
`)

export type LeagueRow = { id: number; name: string; address: string | null; entry_fee: string; lock_ts: number; end_ts: number; require_sgt: number; universe: string; created_at: number }
export type EntryRow = { league_id: number; entry: string; player: string; picks: string; captain: number }

export const q = {
  leagues: () => db.prepare('SELECT * FROM leagues ORDER BY lock_ts DESC').all() as LeagueRow[],
  league: (id: number) => db.prepare('SELECT * FROM leagues WHERE id = ?').get(id) as LeagueRow | undefined,
  entries: (id: number) => db.prepare('SELECT * FROM entries WHERE league_id = ?').all(id) as EntryRow[],
  upsertEntry: (e: EntryRow) =>
    db.prepare('INSERT OR REPLACE INTO entries (league_id, entry, player, picks, captain) VALUES (?, ?, ?, ?, ?)').run(e.league_id, e.entry, e.player, e.picks, e.captain),
  snap: (token: string, ts: number, price: number, liq: number) =>
    db.prepare('INSERT OR IGNORE INTO snapshots (token, ts, price, liq) VALUES (?, ?, ?, ?)').run(token, ts, price, liq),
  snapsBetween: (token: string, from: number, to: number) =>
    db.prepare('SELECT price, liq FROM snapshots WHERE token = ? AND ts >= ? AND ts <= ? ORDER BY ts').all(token, from, to) as { price: number; liq: number }[],
  result: (id: number) => db.prepare('SELECT * FROM results WHERE league_id = ?').get(id) as { root: string; body: string; hash: string; tx: string | null } | undefined,
}
