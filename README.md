<img src="store/icon-512.png" width="96" alt="Ekor logo: a gold token racing with a three-colour tail" />

# Ekor

**Ekor** (Indonesian for *tail*) is a weekly fantasy league for long-tail Solana tokens, built for the Solana Seeker.

Draft 5 small-cap tokens under a salary cap, pick a captain, and lock your team onchain. For a week your team scores on what actually matters in the long tail: did the price go up, and **did the liquidity stay**? Tokens that get rugged lose points. The top three split the pot, paid by an Anchor program through a merkle claim.

One Seeker, one entry: the weekly **Seeker Cup** takes one entry per **Seeker Genesis Token**, so one player can't fill it with throwaway wallets.

<p>
  <img src="docs/screenshots/1-home.png" width="200" alt="Home: leagues and wallet" />
  <img src="docs/screenshots/2-token-card.png" width="200" alt="Token card with CoinGecko safety data and 7-day chart" />
  <img src="docs/screenshots/3-draft.png" width="200" alt="Draft: five picks under the salary cap, captain" />
  <img src="docs/screenshots/4-radar.png" width="200" alt="Rug Radar: draft-pool tokens ranked by liquidity left" />
</p>

Screenshots come from the release APK on an Android emulator with Solana Mobile's fakewallet (`.github/workflows/emulator.yml`).

Scaffolded on 14 Dec 2026 from the official Solana Mobile template (`npx solana-mobile@latest create --template expo-kit-anchor`), which comes with Mobile Wallet Adapter wired up. Everything else in this repo was built for the hackathon: the Anchor program, the scoring oracle and API, the draft and league screens, the home-screen widget and the Seeker Genesis Token check.

**Get it:** [latest APK](https://github.com/PugarHuda/ekor/releases/latest) for Android, Seeker or an emulator with the Fake Wallet. **Watch it:** [2-minute demo](https://youtu.be/wU8LvphrnAY). **Website:** [ekor-api.vercel.app](https://ekor-api.vercel.app).

## Judge's 2-minute tour

1. **Install.** [`ekor.apk`](https://github.com/PugarHuda/ekor/releases/latest) on an Android phone or emulator, plus a wallet: Solana Mobile's [Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter/releases/download/%40solana-mobile/wallet-standard-mobile%400.7.2/fakewallet-v1-debug.apk) is enough. No SOL needed: Ekor sponsors every transaction. The app connects through Seeker Connect or Mobile Wallet Adapter, whichever the phone supports.
2. **Connect, then tap the yellow ticket** of the open weekly league.
3. **Check a token** ("Check token safety"): mint and freeze authority, top-10 holders, 24h buys and sells, a 7-day chart, all from CoinGecko.
4. **Draft five** under the 90 cap (at least one Fresh), tap a pick to make it captain, optionally add a bench pick, **Lock team & enter**, and sign. Your picks are now in a Solana program.
5. **Then try:** the race and the standings on the league page (scores, the Ekor Index and your chart appear once the league is live), **Rug Radar** from the home screen, **scan any token's QR** ("Scan an invite or check any token"), **Create one** under Leagues with friends for a private head-to-head ("Get 100 SKR" covers an entry fee), and **Ekor Pro**.

The **Seeker Cup** ticket needs a Seeker Genesis Token in the connected wallet. Entries labelled "Ekor demo" are our own wallets.

How it works in detail, with the trust model: [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md). Running it yourself: [docs/SETUP.md](docs/SETUP.md).

## In one paragraph

Draft five long-tail Solana tokens for a week. Each scores on its price return **and on whether its liquidity stayed**: a rug costs points, a cheap bench pick can step in, your phone warns you by push or Telegram when a pick drains, and the Ekor Index shows whether you beat simply buying depth. Picks live in a Solana program; prizes pay from the league vault only after 2 of 3 attestations to the posted results (the oracle, a separate verifier in CI that recomputes everything, an offline key), and players can challenge them onchain with a bond. Winners get badge NFTs.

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
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour` | 7-day price chart on the token card |
| `/onchain/networks/solana/pools/{pool}/ohlcv/day` | Form figures: up or down, day by day |

The verifier calls CoinGecko's public onchain API on its own, for prices and for its own liquidity records.

Responses are cached in memory with a per-endpoint TTL, and 429s back off, so a whole league of players costs a few calls per 15 minutes. Following the [attribution guide](https://brand.coingecko.com/resources/attribution-guide), the app shows "Powered by CoinGecko API", linked to coingecko.com/en/api, right above the draft pool and under the standings, and the widget carries the same line.

## How Solana Mobile is used

**Wallet**

- **Seeker Connect**: whenever its SDK finds a wallet it can use (on a Seeker, the phone's own), the app connects and signs through it, with the native button. Otherwise it uses **Mobile Wallet Adapter**, behind one `useWallet` hook (`src/lib/wallet.tsx`). Every transaction is sponsored: the server signs as fee payer and the wallet adds the player's signature (`src/lib/use-sponsored-tx.ts`).
- **Seeker Genesis Token**: the weekly **Seeker Cup** takes one entry per token. The program parses the Token-2022 `TokenGroupMember` extension, checks the group and the holder, and keys the entry by the token's mint (`anchor/programs/ekor/src/sgt.rs`). Genesis Tokens exist only on mainnet, so on devnet the server checks the wallet's mainnet token before it sponsors the entry.
- **SKR**: pots, entry fees, challenge bonds and Ekor Pro. On mainnet the mint is SKR (`SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3`); on devnet a 6-decimal stand-in plays its part, with a faucet in the app.

**Phone**

- **Push alerts** (FCM) and **Telegram alerts** (`@ekor_alerts_bot`): a pick losing half its liquidity, reaching the top three, a settled league. Telegram also gets a recap at the end of the week. Both are switched on with a wallet signature.
- **Home-screen widget**: your rank, your score against the Ekor Index and how many picks are draining, refreshed by a background task.
- **Camera**: scan an invite, or any Solana token's QR code, for a safety card before you buy or draft it.
- **NFC**: write an invite to a tag; tapping a phone on it opens the league. Not yet tried with a physical tag.

**Social**

- **Share cards and Blinks**: a shared team unfurls on X as a picture (`/s/<league>/<entry>`) and carries Frame tags for Farcaster. Public leagues are a Solana Action: `https://dial.to/?action=solana-action:https://ekor-api.vercel.app/actions/league/<id>&cluster=devnet`.
- **Badges**: in weekly leagues the winner, the top three and everyone who beats the Index get a 1-of-1 Token-2022 NFT (`server/src/badges.ts`).
- **Rug Radar**: every token in the draft pool, ranked by the liquidity it has left, and a Hall of survivors across all public leagues. Useful whether or not you play.

The app is in English and Bahasa Indonesia.

## Business model

Ekor earns nothing yet: everything runs on devnet. These four are built and working there:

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
- **NFC on real hardware.** Writing invite tags and opening the app from one are implemented, but untested with a real tag: the emulator has no NFC radio.
- **Phone-to-phone NFC.** Invites can be written to and read from NFC tags, not passed between two phones.
- **Seeker Connect on real hardware.** Connecting and signing through it works on the emulator with Solana Mobile's test wallet; it has not been tried on a physical Seeker.

## License

MIT
