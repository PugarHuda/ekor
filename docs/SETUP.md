# Running Ekor yourself

## Repository

```
anchor/programs/ekor   Anchor program: create_league, fund, enter, settle, claim
anchor/src/client/js   Codama-generated TypeScript client
server/                Hono server: CoinGecko, scoring, results, sponsored transactions
src/                   Expo app (expo-router)
src/widget/            Android widget and background refresh
```

## Setup

Requirements: Node 24+, pnpm, and for the program Rust, the Solana CLI 3.1 and Anchor 1.1.2.

**Program**

```sh
cd anchor
cargo test -p ekor --lib          # merkle, SGT parser
anchor build
solana program deploy target/deploy/ekor.so --program-id <program-keypair.json> --url devnet
cd .. && pnpm codama:js           # regenerate the TypeScript client
```

Devnet program id: `8112auQSY2y23xnPnPtQ81YwDSPcu3tcErmhQ6UhkK3c`

**Server**

```sh
cd server
cp .env.example .env              # add CG_PRO_KEY or CG_DEMO_KEY, ORACLE_KEYPAIR, ADMIN_TOKEN, MINT
pnpm install --ignore-workspace
pnpm test
pnpm start                        # local: SQLite file, jobs on a timer
```

Production runs on Vercel (`pnpm deploy`) at https://ekor-api.vercel.app with a Turso (libSQL) database. A Vercel Schedule (`server/vercel.json`, private function `server/src/tick.ts`) snapshots prices, syncs entries and settles leagues every 15 minutes; `.github/workflows/cron.yml` calls `POST /cron` as a backup.

The oracle keypair pays for sponsored transactions and signs settlements: fund it with devnet SOL. Create a league:

```sh
curl -X POST localhost:8787/admin/leagues -H "authorization: Bearer $ADMIN_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"name":"Weekly League","lockInMin":60,"durationMin":10080,"sponsorPot":"100000000"}'
```

**App**

```sh
pnpm install
cp .env.example .env              # EXPO_PUBLIC_API_URL = your server
npx expo prebuild -p android
npx expo run:android
```

The APK is built by `.github/workflows/apk.yml` and attached to each GitHub release.
