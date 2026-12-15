// Telegram alerts: the same rug, rank and settle alerts as push, for people who'd rather get them in Telegram.
// A wallet signs a one-time link code in the app; the player opens t.me/<bot>?start=<code>, and the webhook
// ties that chat to the wallet. Nothing runs without TELEGRAM_BOT_TOKEN.
const TOKEN = process.env.TELEGRAM_BOT_TOKEN
export const telegramEnabled = !!TOKEN
export const BOT = 'ekor_alerts_bot'

export async function tgSend(chat: number | string, text: string) {
  if (!TOKEN) return false
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(5000),
  })
  return r.ok
}
