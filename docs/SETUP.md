# Running Ekor yourself

## Repository

```
anchor/programs/ekor   Anchor program, 17 instructions (list below)
anchor/src/client/js   Codama-generated TypeScript client
server/src/            Hono server: CoinGecko, scoring, results, sponsored transactions, alerts, cards, Blink, data API
server/scripts/        Verifier, devnet checks, demo wallets
src/app, src/components  Expo app (expo-router)
src/widget/            Android widget and background refresh
scripts/emulator-demo.sh  Taps through the release APK on an emulator and records it
store/                 dApp Store listing assets
```

Program instructions: `create_league`, `fund`, `enter`, `set_bench`, `swap_pick`, `settle`, `take_rake`, `claim`, `refund`, `open_challenge`, `resolve_challenge`, `expire_challenge`, `attest`, `set_verifiers`, `propose_verifiers`, `apply_verifiers`, `cancel_verifiers`.

## Requirements

Node 24 or newer and pnpm. For the program: Rust, the Solana CLI 3.1 and Anchor 1.1.2. For the app: the Android SDK and a JDK.

## Program

```sh
cd anchor
cargo test -p ekor --lib          # merkle, SGT parser, rake
anchor build
solana program deploy target/deploy/ekor.so --program-id <program-keypair.json> --url devnet
cd .. && node anchor/codama-gen.mjs   # regenerate the TypeScript client from target/idl/ekor.json
```

Devnet program id: `8112auQSY2y23xnPnPtQ81YwDSPcu3tcErmhQ6UhkK3c`. In this repo CI builds and deploys it: `gh workflow run program.yml -f deploy=true`.

## Server

```sh
cd server
cp .env.example .env
pnpm install --ignore-workspace
pnpm test
pnpm start                        # API on :8787, SQLite file, jobs on a timer
```

| Variable | What it is |
|---|---|
| `CG_PRO_KEY` or `CG_DEMO_KEY` | CoinGecko API key. It lives only here, never in the app |
| `ORACLE_KEYPAIR` | Secret key as a JSON array. It settles leagues and pays for sponsored transactions: fund it with devnet SOL |
| `MINT` | 6-decimal SPL mint that stands in for SKR; the oracle must be its mint authority |
| `ADMIN_TOKEN`, `CRON_SECRET` | Bearer tokens for `/admin/*` and `/cron` |
| `RPC_URL`, `MAINNET_RPC_URL` | Devnet RPC, and a mainnet RPC for Seeker Genesis Token checks |
| `DISPUTE_SECS` | Dispute window of new leagues in seconds, from 60 to 604800. Default 86400; the live devnet server uses 600 |
| `AUTO_LEAGUE_POT` | Pot (base units) of the Weekly League and Seeker Cup that open by themselves. Unset: none open |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Hosted database. Unset: a local file at `DB_PATH` |
| `FCM_SERVICE_ACCOUNT` | Firebase service account JSON, for push alerts (optional) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | Telegram alerts (optional). Point the bot's webhook at `/telegram/webhook/<secret>` |

Production runs on Vercel at https://ekor-api.vercel.app (`pnpm run deploy` from `server/`). A Vercel Schedule (`server/vercel.json`, private function `server/src/tick.ts`) snapshots prices, syncs entries, settles leagues, sends alerts and opens the next leagues every 15 minutes. `.github/workflows/cron.yml` calls `POST /cron` as a backup.

### Admin calls

All take `authorization: Bearer $ADMIN_TOKEN` and a JSON body.

| Call | Does |
|---|---|
| `POST /admin/leagues` `{"name","lockInMin","durationMin","sponsorPot"}` | Opens a public league |
| `POST /admin/leagues/:id/sponsor` `{"name"}` | Shows "Pot presented by …" |
| `POST /admin/leagues/:id/settle` | Settles by hand, also when a price window is empty |
| `POST /admin/leagues/:id/resolve` | Answers a challenge |
| `POST /admin/api-keys` `{"name"}` | Issues a data API key, shown once |

## Data API

```sh
curl https://ekor-api.vercel.app/v1/token/<mint> -H "x-api-key: $KEY"             # safety card, liquidity kept over 7 days
curl "https://ekor-api.vercel.app/v1/history/<mint>?days=7" -H "x-api-key: $KEY"  # 15-minute price and liquidity, up to 30 days
```

120 requests a minute per key. History exists for tokens that have been in a draft pool.

## Verifier

`server/scripts/setup-verifiers.ts` creates the onchain verifier set once. The verifier then runs in `.github/workflows/verify.yml` with its own key. It is scheduled every 30 minutes, but GitHub's schedule is unreliable, so once started it repeats every 25 minutes for as long as a scoring window is open. Start it before a league locks and before its last 6 hours:

```sh
gh workflow run verify.yml -f lead=200   # keeps going if a window opens within 200 minutes
```

## App

```sh
pnpm install
cp .env.example .env              # EXPO_PUBLIC_API_URL = your server
npx expo prebuild -p android
npx expo run:android
```

Push alerts need your own `google-services.json` in the project root. The wallet identity is the API's domain; `/.well-known/assetlinks.json` (in `server/src/app.ts`) has to carry the fingerprint of your signing certificate, or wallets show the app as unverified.

## CI workflows

| Workflow | Runs | Secrets |
|---|---|---|
| `apk.yml` | On a tag: signed release APK, attached to the GitHub release | `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `GOOGLE_SERVICES_JSON` |
| `program.yml` | Builds and tests the program; deploys on request | `PROGRAM_KEYPAIR`, `DEPLOYER_KEYPAIR` |
| `verify.yml` | The verifier | `VERIFIER_KEYPAIR` |
| `cron.yml` | Backup tick | `CRON_SECRET`, variable `API_URL` |
| `emulator.yml` | Plays the release APK with Solana Mobile's Fake Wallet and records it | none |

## Checks

```sh
cd server && pnpm test                       # scoring, lineups, Index, formats, bench, chat signatures
cd ../anchor && cargo test -p ekor --lib     # merkle, SGT parser, rake
```

Against devnet and the live API, from `server/` (each is bundled with esbuild first, as its header shows):

- `scripts/devnet-challenge.ts`: bench, late swap, settle, challenge, attestations, claim
- `scripts/devnet-rake.ts`: entry fees, the 5% rake, refund refused after settlement
- `scripts/live-user.ts`: a new player's first session, with a cheating attempt at most steps
