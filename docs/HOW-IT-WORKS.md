# How Ekor works

## A week, step by step

1. **The draft pool.** Every league gets up to 60 tokens from CoinGecko's onchain data: trending pools, new pools and the top pools on Solana. Majors and stablecoins are left out, and so is any pool under $30K liquidity. Each token has a tier and a salary:
   - **Fresh** (pool younger than 7 days) scores ×1.5
   - **Mid** (everything in between) scores ×1.2
   - **Established** (FDV or market cap of $50M or more) scores ×1

   The salary runs from 8 to 30. It grows with liquidity and with trading heat (24h volume against liquidity). Each row also shows racecard **form figures**: up or down, day by day, for the last week.

2. **The team.** Five tokens under a 90 cap, with at least one Fresh and at most two Established. The captain scores ×2. An optional **bench pick** (salary 12 or less) steps in for the first pick that gets rugged, without the captain bonus. It has its own `Bench` account onchain.

3. **The lock.** The player signs `enter` with their wallet, and the picks go into an `Entry` account that nobody can change later, the server included. The server pays the network fee, so an empty wallet can play. Until the draft closes, picks can be swapped (`swap_pick`) for tokens that keep the team legal.

4. **The score.** Per token: half the price return (capped to −100…+200%), +30 if it kept half its liquidity, up to +40 for liquidity kept, −60 if less than 20% of the liquidity is left. Start and end values are medians of 15-minute snapshots (the first 2 hours after the lock, the last 6 hours of the week), so one manipulated print can't swing a score. The code is `server/src/score.ts`.

5. **The race.** While the league runs, its page shows the standings as a race, how much of its liquidity every pick has kept, and what share of teams picked it. The **Ekor Index**, the most liquid team the rules allow, runs along as a benchmark that is never ranked or paid. Your score is charted against it, and a well-scoring pick that few teams chose is marked Contrarian. A push or Telegram alert goes out when a pick loses half its liquidity (a quarter with Ekor Pro).

6. **The result.** Ten minutes after the end the oracle publishes the results JSON (prices, scores, payouts) and posts its sha256 and the merkle root of the payouts onchain (`settle`). It refuses while any picked token has an empty price window; only an admin can settle anyway, and the gaps are then listed in the results. In a league with entry fees, `take_rake` moves 5% of the fees to Ekor; the payouts leave room for it.

7. **The dispute window.** Its length is fixed when a league is created: 10 minutes on the current devnet deployment, up to 7 days (`DISPUTE_SECS`). `open_challenge` takes a 10-token bond and the hash of a written reason, and claims wait until it is answered. Upheld: corrected results are posted, the window restarts and the bond is refunded. Rejected: the bond stays in the vault. If the oracle doesn't answer within 2 days, anyone can expire the challenge: the results stand and the bond goes back. The app and API take challenges from players in the league only.

8. **The prize.** Winners claim with a merkle proof. The program pays from the league vault only if the window has passed, no challenge is open and 2 of 3 attestations match the posted root. In public leagues the winner, the top three and everyone who beat the Index also get a 1-of-1 Token-2022 badge NFT.

9. **If the oracle goes silent.** If a league is still unsettled 7 days after it ends, settlement closes and every player can take their entry fee back (`refund`).

## Leagues

| League | Who can enter | Pot |
|---|---|---|
| Weekly League | Anyone, free | House pot (devnet SKR), top three split 60/30/10 |
| Seeker Cup | Seeker owners, one entry per Seeker Genesis Token | House pot, 60/30/10 |
| Private | Whoever has the invite key (QR code, link or NFC tag) | None, or the 10 or 50 SKR entry fees |

Private leagues come in four formats: top three, winner takes all, 50/50 (the top half shares the pot) and a head-to-head duel. Every league has a chat in which each message is signed by its author's wallet.

**The Seeker Cup on devnet.** Genesis Tokens exist only on mainnet. On mainnet the program checks the token itself (`sgt.rs`: Token-2022 group member, entry PDA keyed by the token's mint). On devnet the server checks the wallet's mainnet token before it sponsors the entry, and only entries it checked are counted.

**Ekor demo wallets.** Six wallets run by Ekor play in Weekly League #1 with different strategies, so there is something to race against. They are real entries, labelled "Ekor demo" on the board (`server/scripts/demo-bots.ts`).

## Trust model

The oracle computes the scores, but it can't pay a result on its own word:

- **Picks are onchain.** Entries, bench picks and swaps live in program accounts.
- **Data is public.** Every 15-minute snapshot is at `GET /leagues/:id/snapshots`. The results JSON is published and its sha256 is onchain.
- **2 of 3 attestations before any prize.** The three keys are the oracle, a verifier that runs in GitHub Actions with its own key, and an offline admin key. `claim` counts `attest` accounts for the exact root and settlement.
- **What the verifier checks** (`server/scripts/verify.ts`). It reads entries, bench picks, times and the vault from chain, recomputes every score and the merkle root, compares the snapshot prices with CoinGecko's OHLCV for each token's deepest pool, and compares liquidity with its own records. CoinGecko has no public liquidity history, so the verifier records liquidity itself during the scoring windows; without those records it refuses to attest.
- **The keys can't be swapped quietly.** A new verifier set has to be proposed onchain, wait 3 days, and then be signed by the threshold of the *current* set. Proposals expire after another 7 days and can be cancelled.
- **Corrections are visible.** Reposting results restarts the dispute window and voids earlier attestations, and is impossible while a challenge is open.

### Known limits

- Weekly League #1's start window (15 Dec, 11:27 to 13:27 UTC) has no liquidity records from the verifier: it was reading CoinGecko's keyed endpoint and was rate-limited by the public devnet RPC (both fixed). So for that league it will refuse to attest, and its prizes need the oracle and the offline admin key.
- All three keys belong to the operator. The verifier is a separate program with a separate key, not a separate party: the oracle and the admin key together reach 2 of 3.
- A 10-minute dispute window suits a devnet demo. Real prizes need a day or more.
- The verifier takes the draft pool and the league format from the oracle's API.
- If a league is never settled, `refund` returns entry fees but not a sponsor's contribution to the pot.
- A private league's picks are public onchain, and someone who finds its address can enter without the key. Such an entry is not scored, but it takes a seat.
- The reviews so far were AI-assisted. There has been no professional audit.
