# Ekor

**Ekor** (Indonesian for *tail*) is a weekly fantasy league for long-tail Solana tokens, built for the Solana Seeker.

Draft 5 small-cap tokens under a salary cap, pick a captain, and lock your team onchain. For a week your team scores on what actually matters in the long tail: did the price go up, and **did the liquidity stay**? Tokens that get rugged lose points. The top three split the pot, paid by an Anchor program through a merkle claim.

One Seeker, one entry: leagues can require a **Seeker Genesis Token**, so one player can't fill a league with sybil wallets.

<p>
  <img src="docs/screenshots/1-home.png" width="200" alt="Home: leagues and wallet" />
  <img src="docs/screenshots/2-token-card.png" width="200" alt="Token card with CoinGecko safety data and 7-day chart" />
  <img src="docs/screenshots/3-draft.png" width="200" alt="Draft: five picks under the salary cap, captain" />
  <img src="docs/screenshots/4-entered.png" width="200" alt="Team locked onchain" />
</p>

Screenshots come from the release APK on an Android emulator with Solana Mobile's fakewallet (`.github/workflows/emulator.yml`).

Scaffolded on 14 Dec 2026 from the official Solana Mobile template (`npx solana-mobile@latest create --template expo-kit-anchor`), which comes with Mobile Wallet Adapter wired up. Everything else in this repo was built for the hackathon: the Anchor program, the scoring oracle and API, the draft and league screens, the home-screen widget and the Seeker Genesis Token check.

**Get it:** [latest APK](https://github.com/PugarHuda/ekor/releases/latest) for Android, Seeker or an emulator with the Fake Wallet.

## How it works

1. **Draft.** Every league gets a draft pool of about 60 tokens from CoinGecko's onchain data: trending pools, new pools and the top pools on Solana. Majors and stablecoins are left out, and so is any pool under $30K liquidity. Each token has a tier and a salary:
   - **Fresh** (pool younger than 7 days) scores ×1.5
   - **Menengah** (mid) scores ×1.2
   - **Mapan** (established, FDV ≥ $50M) scores ×1
   
   The salary grows with liquidity and with trading heat (24h volume against liquidity), from 8 to 30. A team is 5 tokens under a 90 cap, with at least 1 Fresh and at most 2 Mapan. The captain scores ×2. Each row shows racecard **form figures**: up or down, day by day, for the last week.
   
   Optional **bench pick**: a sixth token with salary 12 or less. If one of your five gets rugged (under 20% of its liquidity left), the bench steps in for it, without the captain bonus. It is stored onchain in its own `Bench` account (`set_bench`).
2. **Lock.** The player signs the `enter` transaction with Mobile Wallet Adapter. The picks are stored in an `Entry` account, so nobody can change them later, the server included. The server pays the network fee, so a new wallet can play.
3. **Score.** Per token: half the price return (capped to −100…+200%), +30 if it kept half its liquidity, up to +40 for liquidity kept, −60 if 80% of the liquidity left. Start and end prices are medians of 15-minute snapshots (the first 2 hours after lock, the last 6 hours of the week), so one manipulated print can't swing a score.
4. **Follow the week.** The board shows, for every pick, how much of its liquidity is still there and what share of teams picked it. The **Ekor Index**, the most liquid team the rules allow, sits among the standings as a benchmark (never ranked or paid), so you can see whether your picks beat simply buying depth. If one of your picks loses half its liquidity, your phone tells you.
5. **Settle.** At the end, the oracle publishes the results JSON (start and end prices of every picked token, every score, the payouts) and posts its sha256 plus the merkle root of the payouts onchain. Every raw snapshot is public at `GET /leagues/:id/snapshots`, so anyone can re-run `server/src/score.ts`. The oracle refuses to settle while any picked token has an empty price window; only an admin can settle anyway, and the gaps are listed in the published results. A dispute window follows. Anyone can **challenge** the results onchain (`open_challenge`) with a 10-token bond and a written reason; claims wait until the oracle answers. Upheld: corrected results are posted, the window restarts and the bond is refunded. Rejected: the bond stays in the pot. The oracle has 2 days to answer; after that anyone can expire the challenge (`expire_challenge`), the results stand and the bond goes back, and corrections can never move the payout past 7 days after the league ends. After the window, winners claim with a merkle proof, and the program verifies the proof before it pays from the league vault. `server/scripts/devnet-challenge.ts` runs the whole path against devnet.
6. **Late swap and How to play.** Until the draft closes you can swap one pick (`swap_pick`), from replacements that keep the team legal. A How to play screen explains the rules on first launch. During the week your score is charted against the Ekor Index, and picks that few teams chose but that score well are marked Contrarian.
7. **Play with friends.** Create a private league from the app in four formats: top three (60/30/10), winner takes all, 50/50 (the top half shares the pot) or a head-to-head duel, free or with a 10 or 50 SKR entry fee (the fees are the pot; an in-app faucet hands out devnet SKR). It gets a random invite key, carried by its QR code and share link; without it the league can't be opened, and only entries made through the key count. Players in a league get a chat, with every message signed by their wallet. Your record shows leagues played, best finish, top-three finishes, your weekly streak and badges (Winner, Podium, Beat the Index, Rug dodger).

## How the CoinGecko API is used

The server is the only thing that holds the API key: the APK never sees it (see `server/src/coingecko.ts`). It uses the CoinGecko onchain (GeckoTerminal) endpoints:

| Endpoint | Used for |
|---|---|
| `/onchain/networks/solana/trending_pools` | Draft pool: what is moving now |
| `/onchain/networks/solana/new_pools` | Draft pool: the Fresh tier |
| `/onchain/networks/solana/pools` | Draft pool: deepest pools by volume |
| `/onchain/networks/solana/tokens/multi/{addresses}` | Price and liquidity snapshots every 15 min (the scoring engine) |
| `/onchain/networks/solana/tokens/{address}/info` | Token safety card (draft rows and scanned tokens): mint/freeze authority, GT score, holders, description |
| `/onchain/networks/solana/tokens/{address}/pools` | Scanned tokens: top pool, price, liquidity and 24h buys against sells |
| `/onchain/networks/solana/tokens/{address}/top_holders` | Top-10 holder concentration |
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour` | Price chart on the token card |

Responses are cached in memory with a per-endpoint TTL, and 429s back off, so a whole league of players costs a few calls per 15 minutes. Following the [attribution guide](https://brand.coingecko.com/resources/attribution-guide), the app shows "Powered by CoinGecko API", linked to coingecko.com/en/api, right above the draft pool and under the standings, and the widget carries the same line.

## How Solana Mobile is used

- **Mobile Wallet Adapter** (`@wallet-ui/react-native-kit`): connect, and sign the `enter` and `claim` transactions. The server partly signs as fee payer, and the wallet adds the player's signature (`src/lib/use-sponsored-tx.ts`).
- **Seeker Genesis Token**: the program parses the Token-2022 `TokenGroupMember` extension of the SGT mint and checks that its group is the SGT group, and that the player holds it (`anchor/programs/ekor/src/sgt.rs`). The entry PDA is keyed by the SGT mint, so one Seeker gets one entry per league. Devnet has no SGT, so devnet leagues run with `require_sgt = false`, and the app checks the SGT on mainnet to show the badge.
- **SKR**: league pots and entry fees are SPL tokens. On mainnet the mint is SKR (`SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3`). On devnet a 6-decimal stand-in mint plays its part.
- **Push notifications (FCM)**: the app registers its device token; every 15 minutes the server pushes, once each, a rug warning when one of your picks loses half its liquidity, your new rank when you reach the top three, and a settled-league alert (`server/src/push.ts`, Firebase Cloud Messaging HTTP v1). The service account stays on the server; `google-services.json` is written in CI from a secret.
- **Home-screen widget**: an Android widget shows your rank, your score against the Ekor Index and how many of your picks are draining. A background task refreshes it, and falls back to local notifications if push is unavailable.
- **Rug Radar**: every token in the current draft pool, ranked by how much liquidity has left since the draft closed, with how many of each tier drained, and a Hall of survivors across all weekly leagues. Useful whether or not you play.
- **Share cards and Blinks**: sharing your team posts a link that unfurls on X as a picture of your five (`/s/<league>/<entry>`, drawn server-side). Public leagues are also a Solana Action: `https://dial.to/?action=solana-action:https://ekor-api.vercel.app/actions/league/<id>&cluster=devnet` lets anyone enter from X with a quick pick or five tickers.
- **NFC**: write a league invite to an NFC tag from the app; tapping a phone on it opens the league.
- **Seeker Connect**: on Seeker devices the app connects and signs through Seeker Connect (the device's own wallet, native button); elsewhere through Mobile Wallet Adapter, behind one `useWallet` hook (`src/lib/wallet.tsx`).
- **Telegram alerts**: link your wallet to `@ekor_alerts_bot` with a signed one-time link and get the same rug, rank and settle alerts there.
- **Badges**: winners, podium finishers and players who beat the Index in a weekly league get a 1-of-1 Token-2022 NFT with onchain metadata (`server/src/badges.ts`).
- **Farcaster**: share pages carry Frame tags, so a shared team shows up with buttons in Farcaster clients.
- **Camera**: scan a friend's league invite (`ekor://league/<id>`) to join, or scan any Solana token's QR code (a bare mint address or a `solana:` link with `spl-token`) to get its safety card before you buy or draft it: mint and freeze authority, top-10 holders, 24h buys against sells, GT score and a 7-day chart, plus whether it is in this week's draft pool.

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
  -d '{"name":"Liga Minggu Ini","lockInMin":60,"durationMin":10080,"sponsorPot":"100000000"}'
```

**App**

```sh
pnpm install
cp .env.example .env              # EXPO_PUBLIC_API_URL = your server
npx expo prebuild -p android
npx expo run:android
```

The APK is built by `.github/workflows/apk.yml` and attached to each GitHub release.

## Not built yet

- **Mainnet.** Everything runs on devnet with a stand-in SKR mint. Mainnet needs a funded deploy and real SKR pots.
- **Collectible scout cards.** Badges are 1-of-1 NFTs; tradeable per-token cards are not built.
- **Phone-to-phone NFC.** Invites can be written to and read from NFC tags, not passed between two phones.
- **Seeker Connect on real hardware.** It is wired in and used on certified devices, but was only tested in its MWA fallback on the emulator.

## Trust model

The oracle computes the scores, but it can't pay a result on its own word:

- **Picks are onchain.** Entries, bench picks and late swaps live in program accounts; nobody, the server included, can change them after the draft closes.
- **Data is public.** Every 15-minute snapshot is at `GET /leagues/:id/snapshots`, the results JSON is published and its sha256 is onchain.
- **2 of 3 attestations before any prize pays.** The program holds a verifier set for the oracle (`set_verifiers`, created once and never changed): the oracle, an independent verifier in GitHub Actions (`.github/workflows/verify.yml`, its own key) and an offline admin key. `claim` pays only when two of them have attested (`attest`) to the posted root of the current settlement. The CI verifier reads entries, bench picks, lock and end times and the vault straight from chain, recomputes every score and the merkle root with the open scoring code, and cross-checks snapshot prices against CoinGecko's own OHLCV for each token's deepest pool. It attests only on a match; a mismatch fails the job.
- **Challenges.** Anyone can challenge results onchain with a bond during the dispute window; claims wait for the answer, a silent oracle can't hold the pot (the challenge expires after 2 days), and corrections stop 7 days after the league ends.

Known limits: the verifier still takes snapshot *liquidity* and the draft pool from the oracle's API (CoinGecko has no public liquidity history to check against), and the oracle and the admin key both belong to the operator, so together they could reach 2 of 3; the admin key is kept offline for when CI is down.

## License

MIT
