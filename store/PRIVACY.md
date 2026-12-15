# Ekor privacy policy

Last updated: 15 December 2026

Ekor does not ask for your name, email or phone number, and has no accounts, ads or analytics.

## What the Ekor server receives

- Your public wallet address, when you connect, enter a league, buy Ekor Pro, use the devnet faucet or check a Seeker Genesis Token.
- Your picks, captain and bench pick. They are also written to the Solana blockchain and are public there.
- Chat messages you send in a league, with the wallet that signed them. Players in that league, and anyone who can open it, can read them.
- If you challenge a result: the reason you write.
- If you turn on push alerts: your phone's push token from Firebase Cloud Messaging.
- If you link Telegram: your Telegram chat id, tied to your wallet. Send /stop to the bot to remove it.
- A one-way hash of your network address, used to limit how often the free services can be used.

## How long it is kept

Entries, chat messages and price snapshots are kept for as long as a league's results can be checked. A push token is deleted when Firebase reports that it no longer works. Ekor does not sell this data.

## Who else is involved

- Vercel hosts the server and keeps short-lived request logs. Turso hosts the database.
- Google (Firebase Cloud Messaging) delivers push alerts, and Telegram delivers Telegram alerts.
- Token addresses you check are sent to CoinGecko. Your wallet address is not.

## What stays on your phone

- The camera is used only to read QR codes. No image leaves the device.
- NFC is used only to write and read league invites.
- The league you follow, your invite keys and your language choice.

## Your wallet

Your wallet app signs every transaction and message. Ekor never sees your private keys.

Questions, or a request to delete what we hold about your wallet: open an issue at https://github.com/PugarHuda/ekor/issues.
