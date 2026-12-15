# Ekor

**Ekor** (Indonesian for *tail*) is a weekly fantasy league for long-tail Solana tokens, built for the Solana Seeker.

Draft 5 small-cap tokens under a salary cap, pick a captain, and lock your team onchain. For a week your team scores on what actually matters in the long tail: did the price go up, and **did the liquidity stay**? Tokens that get rugged lose points. The top three split the pot, paid by an Anchor program through a merkle claim.

One Seeker, one entry: leagues can require a **Seeker Genesis Token**, so one player can't fill a league with sybil wallets.

<p>
  <img src="docs/screenshots/1-home.png" width="200" alt="Home: leagues and wallet" />
  <img src="docs/screenshots/2-token-card.png" width="200" alt="Token card with CoinGecko safety data and 7-day chart" />
  <img src="docs/screenshots/3-draft.png" width="200" alt="Draft: five picks under the salary cap, captain" />
  <img src="docs/screenshots/4-radar.png" width="200" alt="Rug Radar: draft-pool tokens ranked by liquidity left" />
</p>

Screenshots come from the release APK on an Android emulator with Solana Mobile's fakewallet (`.github/workflows/emulator.yml`).

Scaffolded on 14 Dec 2026 from the official Solana Mobile template (`npx solana-mobile@latest create --template expo-kit-anchor`), which comes with Mobile Wallet Adapter wired up. Everything else in this repo was built for the hackathon: the Anchor program, the scoring oracle and API, the draft and league screens, the home-screen widget and the Seeker Genesis Token check.

**Get it:** [latest APK](https://github.com/PugarHuda/ekor/releases/latest) for Android, Seeker or an emulator with the Fake Wallet.

## Judge's 2-minute tour

1. **Install.** [`ekor.apk`](https://github.com/PugarHuda/ekor/releases/latest) on an Android phone or emulator, plus a wallet: Solana Mobile's [Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter/releases/download/%40solana-mobile/wallet-standard-mobile%400.7.2/fakewallet-v1-debug.apk) is enough. No SOL needed: Ekor sponsors every transaction. On a Seeker it connects through Seeker Connect.
2. **Connect, then tap the yellow ticket** of the open weekly league.
3. **Check a token** ("Check token safety"): mint and freeze authority, top-10 holders, 24h buys and sells, a 7-day chart, all from CoinGecko.
4. **Draft five** under the 90 cap (at least one Fresh), tap a pick to make it captain, optionally add a bench pick, **Lock team & enter**, and sign. Your picks are now in a Solana program.
5. **Then try:** the standings (liquidity kept, Ekor Index, your score chart once the league is live), **Rug Radar** from the home screen, **scan any token's QR** ("Scan an invite or check any token"), and **Create one** under Leagues with friends for a private head-to-head.

How it works in detail, with the trust model: [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md). Running it yourself: [docs/SETUP.md](docs/SETUP.md).

## In one paragraph

Draft five long-tail Solana tokens for a week. Each scores on its price return **and on whether its liquidity stayed**: a rug costs points, a cheap bench pick can step in, your phone warns you by push or Telegram when a pick drains, and the Ekor Index shows whether you beat simply buying depth. Picks live in a Solana program; prizes pay from the league vault only after 2 of 3 attestations to the posted results (the oracle, an independent verifier in CI that recomputes everything, an offline key), and anyone can challenge them onchain with a bond. Winners get badge NFTs.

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
- **NFC**: write a league invite to an NFC tag from the app; tapping a phone on it opens the league. Built, not yet tried with a physical tag.
- **Seeker Connect**: on Seeker devices the app connects and signs through Seeker Connect (the device's own wallet, native button); elsewhere through Mobile Wallet Adapter, behind one `useWallet` hook (`src/lib/wallet.tsx`).
- **Telegram alerts**: link your wallet to `@ekor_alerts_bot` with a signed one-time link and get the same rug, rank and settle alerts there.
- **Badges**: winners, podium finishers and players who beat the Index in a weekly league get a 1-of-1 Token-2022 NFT with onchain metadata (`server/src/badges.ts`).
- **Farcaster**: share pages carry Frame tags, so a shared team shows up with buttons in Farcaster clients.
- **Camera**: scan a friend's league invite (`ekor://league/<id>`) to join, or scan any Solana token's QR code (a bare mint address or a `solana:` link with `spl-token`) to get its safety card before you buy or draft it: mint and freeze authority, top-10 holders, 24h buys against sells, GT score and a 7-day chart, plus whether it is in this week's draft pool.
## Business model

Today Ekor earns nothing real: everything is on devnet. All four are built and running on devnet:

1. **Rake on paid leagues.** `take_rake` moves 5% of a paid league's entry fees (never a sponsor's or the house pot) to Ekor's own token account, once, after settlement and before claims; the posted payouts leave room for it.
2. **Sponsored pots.** Anyone can fund a league's pot onchain (`fund`), and a sponsor's name shows on the ticket and the league ("Pot presented by …"). Sponsors never buy a place in the draft pool: the pool stays rules-only, or the game becomes shilling.
3. **Rug Radar data API.** `GET /v1/token/{mint}` and `/v1/history/{mint}` serve the safety card, liquidity kept and the 15-minute price and liquidity history, with an API key (120 requests a minute) for wallets, launchpads and bots.
4. **Ekor Pro**, 50 SKR for 30 days: rug alerts at 25% liquidity lost instead of 50%, and ten private leagues a day instead of one. The payment is a sponsored SKR transfer that the server checks onchain; a signature counts once. Playing stays free.

Running costs are small: Solana fees are a few cents per player per week, so a 5% rake and one sponsor a week cover the pot, the server and the fees.

## Setup

```bash
# server: the CoinGecko key lives here only, never in the app
cd server && cp .env.example .env    # CG_PRO_KEY or CG_DEMO_KEY, ORACLE_KEYPAIR, ADMIN_TOKEN, MINT
pnpm install --ignore-workspace && pnpm test && pnpm start   # API on :8787
# app
cd .. && pnpm install && cp .env.example .env   # EXPO_PUBLIC_API_URL = your server
npx expo prebuild -p android && npx expo run:android
```

The full guide (program deploy, devnet mint, leagues, CI workflows, verifier, push and Telegram) is in [docs/SETUP.md](docs/SETUP.md).

## Not built yet

- **Mainnet.** Everything runs on devnet with a stand-in SKR mint. Mainnet needs a funded deploy and real SKR pots.
- **Collectible scout cards.** Badges are 1-of-1 NFTs; tradeable per-token cards are not built.
- **NFC on real hardware.** Writing and reading invite tags is implemented but has only been exercised without an NFC radio (the emulator has none).
- **Phone-to-phone NFC.** Invites can be written to and read from NFC tags, not passed between two phones.
- **Seeker Connect on real hardware.** It is wired in and used on certified devices, but was only tested on the emulator with Solana Mobile's test wallet.

## License

MIT
