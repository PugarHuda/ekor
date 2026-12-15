// Share card: a 1200x630 PNG of one team, drawn as SVG and rasterised with resvg (no browser).
// The /s/... page around it carries the og:image tags, so a link posted on X unfurls with the picture.
import { Resvg } from '@resvg/resvg-js'
import { join } from 'node:path'

const FONTS = ['BigShouldersDisplay_900Black', 'BarlowSemiCondensed_600SemiBold', 'BarlowSemiCondensed_700Bold'].map((f) => join(process.cwd(), 'fonts', `${f}.ttf`))
const C = { turf: '#0F3D2E', deep: '#0A2C21', rail: '#1D5442', chalk: '#F1EEDF', dim: '#A3C4B4', silk: '#FFCC33', loss: '#FF7A66' }
const TIER: Record<string, string> = { fresh: '#FF9466', menengah: '#86CCF5', mapan: '#D9D3BC' }
// Greedy word wrap by character count: enough for one short line of Barlow Semi Condensed.
const wrap = (s: string, n: number) => s.split(' ').reduce<string[]>((ls, w) => (ls.length && (ls[ls.length - 1] + ' ' + w).length <= n ? ((ls[ls.length - 1] += ' ' + w), ls) : [...ls, w]), [])
const esc = (s: string) => s.replace(/[<>&"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

export type CardData = {
  league: string
  headline: string // "#2 of 14" or "Locked in"
  sub: string // "Beating the Ekor Index by 12.3" or "Draft closes in 6h"
  picks: { symbol: string; tier: string; points: number | null; captain: boolean }[]
}

export function cardSvg(d: CardData) {
  const rows = d.picks
    .map((p, i) => {
      const y = 190 + i * 66
      const pts = p.points == null ? '' : `<text x="1120" y="${y + 40}" text-anchor="end" font-family="Big Shoulders Display" font-weight="900" font-size="44" fill="${p.points >= 0 ? C.chalk : C.loss}">${p.points.toFixed(1)}</text>`
      return `<rect x="640" y="${y}" width="480" height="58" fill="${C.deep}"/><rect x="640" y="${y}" width="8" height="58" fill="${TIER[p.tier] ?? C.dim}"/>
<text x="668" y="${y + 40}" font-family="Big Shoulders Display" font-weight="900" font-size="38" fill="${C.chalk}">${esc(p.symbol.slice(0, 12))}</text>
${p.captain ? `<text x="1000" y="${y + 37}" text-anchor="end" font-family="Barlow Semi Condensed" font-weight="700" font-size="22" fill="${C.silk}">captain ×2</text>` : ''}${pts}`
    })
    .join('\n')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="${C.turf}"/><rect width="14" height="630" fill="${C.silk}"/>
<text x="70" y="150" font-family="Big Shoulders Display" font-weight="900" font-size="150" fill="${C.chalk}">ekor</text>
<text x="74" y="230" font-family="Barlow Semi Condensed" font-weight="600" font-size="34" fill="${C.dim}">${esc(d.league)}</text>
<rect x="70" y="270" width="500" height="250" rx="10" fill="${C.silk}"/>
<text x="100" y="380" font-family="Big Shoulders Display" font-weight="900" font-size="104" fill="${C.deep}">${esc(d.headline)}</text>
${wrap(d.sub, 30).map((line, k) => `<text x="102" y="${440 + k * 36}" font-family="Barlow Semi Condensed" font-weight="700" font-size="30" fill="${C.deep}">${esc(line)}</text>`).join('')}
<text x="640" y="170" font-family="Barlow Semi Condensed" font-weight="700" font-size="28" fill="${C.dim}">My five long shots</text>
${rows}
<text x="74" y="590" font-family="Barlow Semi Condensed" font-weight="600" font-size="26" fill="${C.dim}">A weekly fantasy league for long-tail Solana tokens. Powered by CoinGecko API.</text>
</svg>`
}

// A badge picture: square, the badge title in silk on turf, with the league it was earned in.
export const badgePng = (title: string, league: string, line: string) =>
  new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800">
<rect width="800" height="800" fill="${C.turf}"/><rect x="40" y="40" width="720" height="720" rx="24" fill="none" stroke="${C.silk}" stroke-width="10"/>
<text x="400" y="200" text-anchor="middle" font-family="Big Shoulders Display" font-weight="900" font-size="110" fill="${C.chalk}">ekor</text>
${wrap(title, 12).map((t, k) => `<text x="400" y="${380 + k * 120}" text-anchor="middle" font-family="Big Shoulders Display" font-weight="900" font-size="130" fill="${C.silk}">${esc(t)}</text>`).join('')}
<text x="400" y="640" text-anchor="middle" font-family="Barlow Semi Condensed" font-weight="700" font-size="40" fill="${C.chalk}">${esc(league)}</text>
<text x="400" y="695" text-anchor="middle" font-family="Barlow Semi Condensed" font-weight="600" font-size="32" fill="${C.dim}">${esc(line)}</text>
</svg>`, { font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Barlow Semi Condensed' } }).render().asPng()

export const cardPng = (d: CardData) =>
  new Resvg(cardSvg(d), { font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Barlow Semi Condensed' } }).render().asPng()
