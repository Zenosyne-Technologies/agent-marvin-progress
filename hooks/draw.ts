import type { AgentRun } from '../types'
import { GENERIC, HEX, MOD_MOTIONS } from './avatar'
import type { Avatar } from './avatar'
import { COSTUME_ART, CRAB_CSS, crabBody, stamp } from './costumes'
import type { Fill } from './costumes'
import { effortWord, isRtl } from './state'

// Shared drawing: text measuring and fitting, numbers, the crab (its art in costumes.ts,
// its avatar resolved in avatar.ts), and the SVG pieces the band and the pane draw with.


// Deterministic noise so the dither does not shimmer between redraws.
export const noise = (x: number, y: number): number => {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
  return s - Math.floor(s)
}

// The whole row is one SVG: the desktop wraps sibling elements onto new lines,
// so title, bar, percent and the crab live in one drawing; only the count and
// the Details are Buttons beside it.
export const H = 22
export const BAR_H = 16
export const CRAB_W = 26
// The crab's drawing grid is 30 units wide, props included.
export const CRAB_BOX = 30
export const CELL = 3
export const FONT = "-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',sans-serif"

export const xml = (s: string): string =>
  s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)

// CJK, fullwidth forms and emoji advance about 1em; at 0.56em a Chinese title was sized at half its width and the bar drew over it.
// 中日韩文字、全角标点和 emoji 约占 1em；按 0.56em 算时中文标题宽度被低估近一半，进度条会压到标题上。
export const WIDE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF01-\uFF60\uFFE0-\uFFE6\u{1F300}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u

// Rough advance of system UI text, in em; good enough to size the title's slot.
export const charEm = (ch: string): number =>
  WIDE.test(ch) ? 1 : /[\s.,:;'|!il1()[\]]/.test(ch) ? 0.3 : /[A-ZА-ЯЁmwшщжюМШЩЖЮ@%]/.test(ch) ? 0.72 : 0.56

export const textWidth = (s: string, size: number): number => [...s].reduce((w, ch) => w + charEm(ch) * size, 0)

// Cuts `s` to fit `maxW` pixels, with an ellipsis when it had to cut.
export const fitText = (s: string, size: number, maxW: number): string => {
  if (textWidth(s, size) <= maxW) return s
  let out = ''
  for (const ch of s) {
    if (textWidth(out + ch + '…', size) > maxW) break
    out += ch
  }
  return out + '…'
}

// "Opus 5.5 · low" for a run, or just the model when no effort was seen.
export const runModel = (a: AgentRun): string => (a.effort ? `${modelName(a.model)} · ${effortWord(a.effort)}` : modelName(a.model))

// Haiku 4.5 and the Claude 3 models have a 200K window; the rest, Haiku 5.5 included, 1M.
export const windowOf = (model: string): number => (/haiku-4|claude-3/i.test(model) ? 200_000 : 1_000_000)

export const modelName = (id: string): string => {
  const m = /(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2})(?!\d))?/i.exec(id)
  const [, family = '', major = '', minor] = m ?? []
  if (!family) return id.replace(/^claude-/, '').replace(/\[.*\]$/, '') || '—'
  return `${family.charAt(0).toUpperCase()}${family.slice(1).toLowerCase()} ${major}${minor ? '.' + minor : ''}`
}

export const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export const fmtTokens = (n: number): string =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${Math.round(n)}`

export const fmtCost = (usd: number): string => `$${usd < 10 ? usd.toFixed(2) : usd.toFixed(1)}`

export const fmtTime = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export const elapsed = (a: AgentRun, at: number): number => (a.endedAt ?? Math.max(at, a.startedAt)) - a.startedAt

// --- desktop drawings: each row is one SVG, as the band above the prompt is.

// A Text or Button row on the desktop is about 20px; the detail card is sized in these.
export const LINE_H = 24

export const PANE_CSS = `<style>
.t{fill:#1f1f1f}.s{fill:#6b6b68}.m{fill:#9a9a96}.k{fill:#ecebe8}.ln{stroke:#e4e4e1}.tile{fill:#f4f3f0}
@media (prefers-color-scheme: dark){.t{fill:#ececec}.s{fill:#a8a8a4}.m{fill:#7d7d79}.k{fill:#2c2c2b}.ln{stroke:#333331}.tile{fill:#262625}}
.live{animation:p 1.6s ease-in-out infinite}@keyframes p{50%{opacity:.3}}
@media (prefers-reduced-motion: reduce){.live{animation:none}}
</style>`

export const CRAB_SCALE = 1.1

// Body and props nest inside `bd` so a prop rides the bob and adds its own motion;
// legs stay outside it and step on their own. `mirror` flips the crab inside its
// own box (x .. x + CRAB_BOX * scale) so it faces left. A checked sprite is drawn as the
// costume layer over the body; otherwise the costume's art. Only a moving crab carries
// its motion class (and `run`): a still one has no animation class at all. Every value
// written into the markup is a slug from a closed list or a colour past the hex check.
export const crab = (x: number, y: number, avatar: Avatar, dim = false, isWalking = false, scale = CRAB_SCALE, mirror = false): string => {
  const groups = new Map<string, string[]>([['bd', []]])
  const f: Fill = (cx, cy, w, h, c, cls = 'bd') => {
    if (!groups.has(cls)) groups.set(cls, [])
    groups.get(cls)?.push(`<rect x="${cx}" y="${cy}" width="${w}" height="${h}" fill="${c}"/>`)
  }
  const costume = Object.hasOwn(COSTUME_ART, avatar.costume) ? avatar.costume : 'generic'
  const color = HEX.test(avatar.color) ? avatar.color : GENERIC.color
  const motion = MOD_MOTIONS.includes(avatar.motion) ? avatar.motion : 'walk'
  if (avatar.sprite) {
    crabBody(f)
    stamp(f, 0, 0, avatar.sprite.rows, avatar.sprite.palette)
  } else {
    const art = COSTUME_ART[costume]
    if (art) art(f, color)
    else crabBody(f)
  }
  const group = (cls: string) => `<g class="${cls}">${(groups.get(cls) ?? []).join('')}</g>`
  const props = [...groups.keys()].filter(k => k !== 'bd' && k !== 'la' && k !== 'lb')
  const body = `<g class="bd">${(groups.get('bd') ?? []).join('')}${props.map(group).join('')}</g>`
  const place = mirror ? `translate(${x + CRAB_BOX * scale},${y}) scale(${-scale},${scale})` : `translate(${x},${y}) scale(${scale})`
  const tag = [costume, color, motion, ...(avatar.sprite ? ['sprite'] : []), ...(isWalking ? ['moving'] : [])].join('/')
  const cls = isWalking ? `c-${costume} m-${motion} run` : `c-${costume}`
  return `<g transform="${place}" opacity="${dim ? 0.45 : 1}" shape-rendering="crispEdges" data-avatar="${tag}"><g class="${cls}">${body}${group('la')}${group('lb')}</g></g>`
}

export const statusMark = (x: number, y: number, status: string, color: string): string => {
  if (status === 'running') return `<circle class="live" cx="${x}" cy="${y}" r="3.5" fill="${color}"/>`
  if (status === 'done') return `<path d="M${x - 5} ${y}l3.5 3.5 6.5-7" fill="none" stroke="#3B9C5F" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
  if (status === 'failed') return `<path d="M${x - 4} ${y - 4}l8 8M${x + 4} ${y - 4}l-8 8" stroke="#D0453F" stroke-width="1.8" stroke-linecap="round"/>`
  return `<circle cx="${x}" cy="${y}" r="5" fill="none" stroke="#9a9a96" stroke-width="1.4"/><path d="M${x} ${y - 2.5}v2.8l1.8 1.2" fill="none" stroke="#9a9a96" stroke-width="1.4" stroke-linecap="round"/>`
}

// Panel rows are laid out left to right; in Hebrew each box mirrors across the
// row (`mx`) and text hugs the mirrored side. `words` text may hold Hebrew and
// takes `direction="rtl"` (whose `start` is the right edge); numbers stay
// left to right so "≈$0.25" keeps its order.
export const mx = (W: number, x: number, w = 0): number => (isRtl() ? W - x - w : x)

// Text that starts at x: left-aligned, or right-aligned at the mirrored x.
export const startText = (W: number, x: number, y: number, words = true): string =>
  !isRtl()
    ? `x="${x}" y="${y}"`
    : `x="${W - x}" y="${y}"${words ? ' direction="rtl" text-anchor="start"' : ' text-anchor="end"'}`

// Text that ends at x: right-aligned, or left-aligned at the mirrored x.
export const endText = (W: number, x: number, y: number, words = false): string =>
  !isRtl() ? `x="${x}" y="${y}" text-anchor="end"` : `x="${W - x}" y="${y}"${words ? ' direction="rtl" text-anchor="end"' : ''}`

export const crabWidth = (scale: number): number => Math.round(CRAB_BOX * scale * 100) / 100

// A panel crab at x in a row of width W: on the mirrored side and facing left in Hebrew.
export const rowCrab = (W: number, x: number, y: number, avatar: Avatar, dim = false, isWalking = false): string =>
  crab(mx(W, x, crabWidth(CRAB_SCALE)), y, avatar, dim, isWalking, CRAB_SCALE, isRtl())

export const svg = (W: number, H: number, body: string, css = ''): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${PANE_CSS}${CRAB_CSS}${css}${body}</svg>`

// --- tier ink: a tier's colour as text that reads at 4.5:1 or better on the pane, in either scheme.
// The tier colours are identity (crabs, bars, rules); as 11px text they fall to 3.2-4.3:1, so text
// takes the same hue, deepened toward black for the light pane and lifted toward white for the dark.

export const PANE_BG = { light: '#f4f3f0', dark: '#262625' } as const

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const hexOf = ([r, g, b]: readonly number[]): string => '#' + [r, g, b].map(v => Math.round(Math.max(0, Math.min(255, v ?? 0))).toString(16).padStart(2, '0')).join('')
const luminance = (hex: string): number => {
  const [r, g, b] = rgb(hex).map(v => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}
/** WCAG contrast ratio of two `#RRGGBB` colours. */
export const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return ((x ?? 0) + 0.05) / ((y ?? 0) + 0.05)
}
const toward = (hex: string, to: number, t: number): string => hexOf(rgb(hex).map(v => v + (to - v) * t))

/** The tier colour's text inks: the nearest shade of its hue at 4.6:1 on each pane background. */
export function tierInk(hex: string): { light: string; dark: string } {
  const safe = /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex : '#888780'
  let light = safe
  let dark = safe
  for (let t = 0.04; t <= 1 && contrast(light, PANE_BG.light) < 4.6; t += 0.04) light = toward(safe, 0, t)
  for (let t = 0.04; t <= 1 && contrast(dark, PANE_BG.dark) < 4.6; t += 0.04) dark = toward(safe, 255, t)
  return { light, dark }
}

/**
 * A colour's ink class, named after the colour itself: drawings may share one stylesheet (an
 * inline SVG's style is the document's), so two rows of different tiers never redefine one name.
 */
export const inkClass = (hex: string): string => `ink-${(/^#[0-9A-Fa-f]{6}$/.test(hex) ? hex : '#888780').slice(1).toLowerCase()}`

/** The ink rules for the colours a drawing writes text in, each under its `inkClass`. */
export const inkCss = (colors: readonly string[]): string =>
  `<style>${[...new Set(colors)]
    .map(hex => {
      const k = tierInk(hex)
      const cls = inkClass(hex)
      return `.${cls}{fill:${k.light}}@media (prefers-color-scheme: dark){.${cls}{fill:${k.dark}}}`
    })
    .join('')}</style>`

export const headerHeight = (title: string): number => (title ? 72 : 44)

// The task's own progress when the worker reports steps; a finished run is full.
export const progressOf = (a: AgentRun): number | null => {
  if (a.status === 'done') return 1
  if (a.stepTotal) return Math.min(1, (a.stepDone ?? 0) / a.stepTotal)
  return null
}

export const ctxOf = (a: AgentRun): number => (a.contextMax ? Math.min(100, Math.round((a.contextTokens / a.contextMax) * 100)) : 0)

// --- terminal drawing: the same rows in text.

export const ctxBar = (pct: number, width: number): string => {
  const filled = Math.round((width * pct) / 100)
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled))
}

export const STATUS_GLYPH: Record<string, string> = { running: '●', done: '✓', failed: '✗', planned: '◷' }

// Terminal cells a string takes: wide characters (CJK, emoji, ❓) take two.
export const cells = (s: string): number => [...s].reduce((n, ch) => n + (WIDE.test(ch) || /\p{Emoji_Presentation}/u.test(ch) ? 2 : 1), 0)
