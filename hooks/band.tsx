import { atom, read } from 'claude-code'
import type { On, RenderElement } from 'claude-code'

import type { AgentRun, Flow } from '../types'
import { resolveAvatar } from './avatar'
import type { Avatar } from './avatar'
import { CRAB_CSS, glyphOf } from './costumes'
import { BAR_H, CELL, CRAB_BOX, CRAB_W, FONT, H, cells, crab, fitText, noise, textWidth, xml } from './draw'
import { fleetLabel, openFleet } from './fleet/pane'
import { activeTask, flowLabel, knownKeys, ratio, runKey, taskLabel, taskStates, totalOf } from './flow'
import { FLEET_DEFAULT, currentRegistry, isRtl, refreshRegistry, tierOfRun, togglePane, tr } from './state'
import { bodyModel, bodySvg, bodyText, idleBodySvg, isBandOpen, toggleBand, toggleCells } from './tasks'

// The band above the prompt, shared with marvin's open-questions sidebar
// (progress-panel.md, "Shared band"): this mod's segment first, marvin's questions
// segment last. How the band is shared depends on the engine:
// - Up to 2.1.318 the band is ONE chain and ONE row: this mod's segment first, then
//   `await next(e)`, the row of whatever sits beneath in the chain (marvin's questions
//   segment in a Marvin session). The segment beneath is never cut: only this one shrinks,
//   dropping the epic title, then the milestone, then the bar's label.
// - From 2.1.330 `AbovePrompt` is asked once per plugin (`e.plugin`, a default matcher key)
//   and `AbovePromptList` stacks the rows in chain order: `next(e)` here is only the
//   bottom of this mod's own row, and the questions segment is a row of its own that
//   nothing cuts. `registerBandOrder` moves this mod's row to the top (`progressFirst`)
//   and marvin's own list hook moves the questions row to the bottom, so the band reads
//   progress, any other plugin's rows, then questions, whichever way the chain seats them.
// Claude Code's own placeholder ({ type: 'engine' }) is dropped, never nested: the desktop
// drops a band that nests it. Nothing to show means `next(e)` comes back unchanged. In a
// fleet master the segment also carries `Fleet N epics · done/total · ⚑n blocked` (its press
// opens the fleet pane), still before the questions segment. Under `mode=sub` the orchestrator's
// tasks are its units (a task whose key is a sub-session's epic, once seen) and its own small
// tasks: the label reads `units x/y · a/b`, the units first, then its own.
//
// Since 0.3.0 the segment has no close: it shows whenever the session has progress (a
// reported flow, or a Marvin worker's task) and leaves only when there is none. The engine's
// own `[-]` still collapses the whole band. `Details` opens the tasks behind `x/y` (tasks.tsx).

const flow = atom({ plugin: 'marvin-progress', key: 'flow' } as const, null)
const agents = atom({ plugin: 'marvin-progress', key: 'agents' } as const, [])
const session = atom({ plugin: 'marvin-progress', key: 'session' } as const, { isMarvin: null })
const inflight = atom({ plugin: 'marvin-progress', key: 'inflight' } as const, 0)
const fleet = atom({ plugin: 'marvin-progress', key: 'fleet' } as const, FLEET_DEFAULT)

const ACCENT = '#8f8cf4'
const DONE = '#5fbf8f'

/** What the row says, before it is fitted to a width. */
export type BandModel = {
  milestone: string
  epic: string
  label: string
  ratio: number
  /** Tasks done plus tasks in flight, out of the total: the bar's faint layer. */
  reach: number
  total: number
  hasBar: boolean
  isFinished: boolean
  active: string
  /**
   * What is still in play: the runs going now plus the open tasks no run is on (waiting, or
   * between gates). Closed tasks and finished runs are not counted (`x/y` measures those).
   */
  crew: number
  isWorking: boolean
  /** The crab the row draws: the newest running run's, else the main session's conductor. */
  avatar: Avatar
  /** A Marvin session with nothing in play: the quiet `Marvin · idle` row. */
  isIdle: boolean
  /** On the idle row: the epic this session last finished, `Epic ✓ 6/6`; '' when none. */
  last: string
  /** Under `mode=sub`: the flow's tasks that are units, how many closed; `label` then counts the own tasks. */
  units?: { done: number; total: number }
}

type Fit = { title: string; label: string }

// The narrowing order: whole title, milestone only, no title, then no bar label.
const fits = (m: BandModel): Fit[] => {
  const both = [m.milestone, m.epic].filter(Boolean).join(' · ')
  const out: Fit[] = [{ title: both, label: m.label }]
  if (m.milestone && m.epic) out.push({ title: m.milestone, label: m.label })
  if (both) out.push({ title: '', label: m.label })
  if (m.label) out.push({ title: '', label: '' })
  return out
}

// ---------------------------------------------------------------------------
// Width of what is beneath, in terminal cells (an Svg counts its pixels at 8 a cell).

type El = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
const widthOf = (node: unknown): number => {
  if (typeof node === 'string') return cells(node)
  if (!node || typeof node !== 'object') return 0
  const el = node as El
  if (el.type === 'Svg') return Math.ceil(Number(el.props?.width ?? 0) / 8)
  const kids = (el.children ?? []).map(widthOf)
  if (el.type === 'Button') return Math.max(cells(String(el.props?.label ?? '')), kids.reduce((a, b) => a + b, 0)) + 2
  if (el.type === 'Box' && el.props?.flexDirection === 'column') return Math.max(0, ...kids)
  const gap = el.type === 'Box' ? Number(el.props?.gap ?? 0) * Math.max(0, kids.length - 1) : 0
  return kids.reduce((a, b) => a + b, 0) + gap
}

// ---------------------------------------------------------------------------
// Desktop: the segment is one Svg (title, bar, label and the active task) plus its buttons.

const DOT_X = 16

const svgNeed = (m: BandModel, f: Fit): number => {
  const title = f.title ? textWidth(f.title, 13) + 12 : 0
  const pill = f.label ? textWidth(f.label, 11) + 24 : 0
  const bar = m.hasBar ? Math.max(60, pill + 20) + 10 : 0
  const active = m.active ? Math.min(textWidth(m.active, 12.5), 260) + 8 : 0
  return DOT_X + title + bar + active + CRAB_W + 6
}

export const rowSvg = (m: BandModel, f: Fit, W: number): string => {
  const rtl = isRtl()
  const title = f.title ? fitText(f.title, 13, Math.max(40, W * 0.4)) : ''
  const BAR_X = Math.round(DOT_X + (title ? textWidth(title, 13) + 12 : 0))
  const activeW = m.active ? Math.min(textWidth(m.active, 12.5) + 8, Math.max(0, W - BAR_X - (m.hasBar ? 70 : 0) - CRAB_W - 6)) : 0
  const BAR_W = m.hasBar ? Math.max(40, W - BAR_X - activeW - CRAB_W - 16) : 0
  const color = m.isFinished ? DONE : ACCENT
  const y0 = (H - BAR_H) / 2
  const fillW = Math.round(BAR_W * m.ratio)
  const runW = Math.round(BAR_W * m.reach)
  // Positions are worked out left to right; right to left mirrors each box inside the
  // bar (`bx`) and across the row (`rx`). Text is never mirrored.
  const bx = (x: number, w: number): number => (rtl ? BAR_W - x - w : x)
  const rx = (x: number, w: number): number => (rtl ? W - x - w : x)

  // Dithered fill: sparse at the start, dense toward the head; in flight drawn faint.
  const dots: string[] = []
  const faint: string[] = []
  const cols = Math.floor(fillW / CELL)
  const rows = Math.floor(BAR_H / CELL)
  for (let c = 0; c < cols; c++) {
    const density = 0.35 + 0.6 * Math.pow(c / Math.max(1, cols), 1.2)
    for (let r = 0; r < rows; r++) {
      if (noise(c, r) < density) dots.push(`<rect class="t${Math.floor(noise(r, c) * 4)}" x="${bx(c * CELL + 1, 2)}" y="${r * CELL + 1}" width="2" height="2"/>`)
    }
  }
  for (let c = cols; c < Math.floor(runW / CELL); c++) {
    for (let r = 0; r < rows; r++) {
      if (noise(c + 7, r + 3) < 0.2) faint.push(`<rect class="t${Math.floor(noise(r + 5, c) * 4)}" x="${bx(c * CELL + 1, 1.7)}" y="${r * CELL + 1}" width="1.7" height="1.7"/>`)
    }
  }
  const ticks: string[] = []
  for (let i = 1; i < m.total; i++) {
    const x = Math.round((BAR_W * i) / m.total)
    if (x > fillW + 4) ticks.push(`<rect x="${bx(x, 1.5)}" y="${BAR_H / 2 - 4}" width="1.5" height="8" rx="0.75"/>`)
  }
  const pillW = f.label ? Math.round(18 + f.label.length * 6.6) : 0
  const pillX = bx(Math.max(0, Math.min(BAR_W - pillW, fillW - pillW)), pillW)
  const titleAt = rtl ? `x="${W - DOT_X}" direction="rtl" text-anchor="start"` : `x="${DOT_X}"`
  const activeX = BAR_X + (m.hasBar ? BAR_W + 10 : 0)
  const active = m.active ? fitText(m.active, 12.5, activeW) : ''
  const activeAt = rtl ? `x="${W - activeX}" text-anchor="end"` : `x="${activeX}"`
  const bar = m.hasBar
    ? `<g transform="translate(${rx(BAR_X, BAR_W)},${y0})">
<rect class="k" width="${BAR_W}" height="${BAR_H}" rx="${BAR_H / 2}"/>
<g clip-path="url(#c)"><g fill="${color}">${dots.join('')}</g><g fill="${color}" opacity="0.45">${faint.join('')}</g><g class="tk">${ticks.join('')}</g></g>
${f.label ? `<rect x="${pillX}" width="${pillW}" height="${BAR_H}" rx="${BAR_H / 2}" fill="${color}"/><text x="${pillX + pillW / 2}" y="${BAR_H / 2 + 4}" text-anchor="middle"${rtl ? ' direction="rtl"' : ''} font-family="${FONT}" font-size="11" font-weight="600" fill="#ffffff">${xml(f.label)}</text>` : ''}
</g>`
    : ''

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<style>
.t{fill:#1f1f1f}.m{fill:#6b6b68}.k{fill:#e4e4e2}.tk{fill:#b4b4b0}
@media (prefers-color-scheme: dark){.t{fill:#ececec}.m{fill:#a8a8a4}.k{fill:#2c2c2c}.tk{fill:#5a5a5a}}
.t0,.t1,.t2,.t3{animation:tw ${m.isFinished ? 3.2 : 2.2}s ease-in-out infinite}
.t1{animation-duration:${m.isFinished ? 3.8 : 2.8}s;animation-delay:-.7s}.t2{animation-duration:${m.isFinished ? 4.4 : 1.9}s;animation-delay:-1.3s}.t3{animation-duration:${m.isFinished ? 3.5 : 3.3}s;animation-delay:-.4s}
@keyframes tw{0%,100%{opacity:1}50%{opacity:${m.isFinished ? 0.8 : 0.3}}}
@media (prefers-reduced-motion: reduce){.t0,.t1,.t2,.t3{animation:none}}
</style>
<defs><clipPath id="c"><rect x="0" y="0" width="${BAR_W}" height="${BAR_H}" rx="${BAR_H / 2}"/></clipPath></defs>
<circle cx="${rtl ? W - 5 : 5}" cy="${H / 2}" r="4" fill="${color}"/>
${title ? `<text class="t" ${titleAt} y="${H / 2 + 4.5}" font-family="${FONT}" font-size="13" font-weight="500">${xml(title)}</text>` : ''}
${bar}
${active ? `<text class="m" ${activeAt} y="${H / 2 + 4.5}" font-family="${FONT}" font-size="12.5" font-variant-numeric="tabular-nums">${xml(active)}</text>` : ''}
${CRAB_CSS}${crab(rx(W - CRAB_W + 1, CRAB_BOX * 0.8), 0, m.avatar, false, m.isWorking, 0.8, rtl)}
</svg>`
}

// ---------------------------------------------------------------------------
// Terminal: the same segment in text cells.

const MIN_BAR = 6
const termNeed = (m: BandModel, f: Fit): number =>
  2 + (f.title ? cells(f.title) + 1 : 0) + (m.hasBar ? MIN_BAR + 2 + 1 : 0) + (f.label ? cells(f.label) + 1 : 0) + (m.active ? cells(m.active) + 3 : 0) + cells(`×${m.crew}`) + 3 + toggleCells() + 1

const barText = (r: number, width: number): string => {
  const filled = Math.round(width * r)
  return '▕' + '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled)) + '▏'
}

// ---------------------------------------------------------------------------

// The newest running run's own crab; with nothing running, the main session's (the orchestrator's conductor).
const bandAvatar = (list: readonly AgentRun[]): Avatar => {
  const run = list.filter(a => a.status === 'running').at(-1)
  return run ? resolveAvatar(run.type, tierOfRun(run), currentRegistry()) : resolveAvatar('', 'orchestrator', currentRegistry())
}

/** The runs still in play: running, and not on a task already reported closed. */
export const liveRuns = (list: readonly AgentRun[], f: Flow | null): AgentRun[] => {
  const known = knownKeys(f)
  return list.filter(a => {
    if (a.status !== 'running') return false
    const key = runKey(a, known)
    return !(key && f?.closed.includes(key))
  })
}

/** `Epic ✓ 6/6`: a finished flow as the idle row names it. */
export const lastLabel = (f: Flow): string => {
  const name = f.epic || f.milestone || ''
  const total = totalOf(f)
  return [name, `✓${total ? ` ${f.done}/${total}` : ''}`].filter(Boolean).join(' ')
}

/** The idle row: the resting conductor, and the epic last finished when there is one. */
const idleModel = (f: Flow | null): BandModel => ({
  milestone: '',
  epic: '',
  label: '',
  ratio: 0,
  reach: 0,
  total: 0,
  hasBar: false,
  isFinished: false,
  active: '',
  crew: 0,
  isWorking: false,
  avatar: bandAvatar([]),
  isIdle: true,
  last: f?.isFinished ? lastLabel(f) : '',
})

// The flow's units (tasks keyed by a sub-session's epic) and its own tasks, each `done/total`.
const splitUnits = (f: Flow, unitKeys: ReadonlySet<string>): { units: { done: number; total: number }; own: { done: number; total: number } } | null => {
  const keys = f.tasks.map(t => t.key).filter(k => unitKeys.has(k))
  if (keys.length === 0) return null
  const units = { done: keys.filter(k => f.closed.includes(k)).length, total: keys.length }
  const ownDone = Math.max(0, f.done - units.done)
  return { units, own: { done: ownDone, total: Math.max(totalOf(f) - units.total, ownDone) } }
}

/**
 * The row's content, or null when this mod has nothing to show. A Marvin session always has
 * a row: with nothing in play (no flow yet, or the epic finished and nothing still running)
 * it is the idle row. Anywhere else the band shows only while there is progress. `unitKeys`
 * (under `mode=sub` only): the epics of the sub-sessions seen; a task so keyed is a unit,
 * counted apart from the orchestrator's own tasks.
 */
export function bandModel(f: Flow | null, list: readonly AgentRun[], isMarvin: boolean, pending: number, unitKeys?: ReadonlySet<string>): BandModel | null {
  const states = isMarvin ? taskStates(list, f) : []
  const active = activeTask(list, states)
  const activeText = active ? taskLabel(list, active) : pending > 0 ? `${pending} ${tr().dispatching}` : ''
  if (!f && !(isMarvin && (activeText || pending > 0))) return isMarvin ? idleModel(null) : null
  if (isMarvin && f?.isFinished && !activeText) return idleModel(f)
  const total = f ? totalOf(f) : 0
  const inFlight = states.filter(s => s.status === 'running').length + pending
  // Only what is in play sits beside the crab: closed tasks and finished runs drop off the band.
  const live = liveRuns(list, f)
  // A task a live run works on is counted once, through its run (matched as the details view matches it).
  const known = knownKeys(f)
  const busy = new Set(live.map(a => runKey(a, known)).filter(Boolean))
  const open = f && !f.isFinished ? f.tasks.filter(t => !f.closed.includes(t.key) && !busy.has(t.key)).length : 0
  const split = f && unitKeys?.size ? splitUnits(f, unitKeys) : null
  const label = !split
    ? flowLabel(f, tr().done)
    : [`${tr().fleet.units} ${split.units.done}/${split.units.total}`, f?.isFinished ? tr().done : split.own.total ? `${split.own.done}/${split.own.total}` : ''].filter(Boolean).join(' · ')
  return {
    milestone: f?.milestone ?? '',
    epic: f?.epic ?? '',
    label,
    ratio: ratio(f),
    reach: total ? Math.min(1, ((f?.done ?? 0) + inFlight) / total) : 0,
    total,
    hasBar: !!f && (total > 0 || f.isFinished),
    isFinished: !!f?.isFinished,
    active: activeText,
    crew: live.length + open,
    isWorking: live.length > 0,
    avatar: bandAvatar(live),
    isIdle: false,
    last: '',
    ...(split ? { units: split.units } : {}),
  }
}

// The idle row on the desktop: the resting crab, `Marvin · idle`, and the epic last finished.
export const idleSvg = (m: BandModel, word: string, last: string, maxW: number): { svg: string; width: number } => {
  const rtl = isRtl()
  const wordX = CRAB_W + 8
  const wordW = textWidth(word, 13)
  const lastX = wordX + wordW + 12
  const room = Math.max(0, maxW - lastX - 4)
  const lastText = last && room > 40 ? fitText(last, 12.5, room) : ''
  // As wide as the row's room, so Show lands at the band's right end as on the live row.
  const W = Math.max(Math.ceil(lastText ? lastX + textWidth(lastText, 12.5) + 4 : wordX + wordW + 4), Math.floor(maxW))
  const at = (x: number) => (rtl ? `x="${W - x}" direction="rtl" text-anchor="start"` : `x="${x}"`)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<style>.m{fill:#6b6b68}.f{fill:#9a9a96}@media (prefers-color-scheme: dark){.m{fill:#a8a8a4}.f{fill:#7d7d79}}</style>
${CRAB_CSS}${crab(rtl ? W - CRAB_BOX * 0.8 : 0, 0, m.avatar, false, false, 0.8, rtl)}
<text class="m" ${at(wordX)} y="${H / 2 + 4.5}" font-family="${FONT}" font-size="13" font-weight="500" data-idle="1">${xml(word)}</text>
${lastText ? `<text class="f" ${at(lastX)} y="${H / 2 + 4.5}" font-family="${FONT}" font-size="12.5">${xml(lastText)}</text>` : ''}
</svg>`
  return { svg, width: W }
}

/** One row of the 2.1.330+ band as `AbovePromptList` hands it: whose it is (and its tree, carried as given). */
export type BandRow = { readonly plugin: string }

/** Whether a band row is this mod's: its bare name, or the name with an `@<marketplace>`. */
export const isOwnRow = (plugin: string): boolean => plugin === 'marvin-progress' || plugin.startsWith('marvin-progress@')

/**
 * The rows with this mod's moved to the top, every other row kept in the order it came;
 * the very array when this mod's row is already first, or absent. Each row is the one
 * handed in (the engine compares them by value). It never needs to find marvin's row:
 * marvin's own `AbovePromptList` hook moves that row to the end, and "mine first" and
 * "marvin's last" give progress, the others, then questions in whichever order the two
 * hooks run.
 */
export const progressFirst = <R extends BandRow>(rows: readonly R[]): readonly R[] => {
  const mine = rows.filter(r => isOwnRow(r.plugin))
  if (mine.length === 0 || rows.slice(0, mine.length).every(r => isOwnRow(r.plugin))) return rows
  return [...mine, ...rows.filter(r => !isOwnRow(r.plugin))]
}

type ListEvent = { props: { rows: readonly BandRow[] } }
type ListHook = (event: 'ui.render', matcher: { component: 'AbovePromptList' }, hook: ($: unknown, e: ListEvent, next: (e: ListEvent) => unknown) => unknown) => unknown

/**
 * 2.1.330+: this mod's row first in the band, whatever else it holds. An engine
 * before `AbovePromptList` never raises it (its one-row chain orders the segments
 * itself), so the hook is typed by hand: the 2.1.318 typings do not name the component.
 */
export function registerBandOrder(on: On): void {
  ;(on as unknown as ListHook)('ui.render', { component: 'AbovePromptList' }, ($, e, next) => {
    const rows = Array.isArray(e?.props?.rows) ? progressFirst(e.props.rows) : undefined
    return next(rows === undefined || rows === e.props.rows ? e : { ...e, props: { ...e.props, rows } })
  })
}

export function registerBand(on: On): void {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    // Read while drawing, so a new publish of marvin's registry draws the row again.
    await refreshRegistry($)
    const f = await read($, flow)
    const list = await read($, agents)
    const isMarvin = (await read($, session)).isMarvin === true
    const fs = await read($, fleet)
    const units = fs.isMaster && fs.mode === 'sub' ? new Set(fs.unitKeys ?? []) : undefined
    const m = bandModel(f, list, isMarvin, await read($, inflight), units)
    const fl = fleetLabel(fs)
    if (!m && !fl) return next(e)
    const drawn = await Promise.resolve(next(e)).catch(() => null)
    const beneath = drawn && typeof drawn === 'object' && (drawn as El).type !== 'engine' ? drawn : null
    const room = Math.max(10, (e.props.bodyColumns || 100) - (beneath ? widthOf(beneath) + 1 : 0) - (fl ? cells(fl) + 3 : 0))

    const { Box, Text, Button } = $.ui.resolve(e)
    const fleetButton = fl ? <Button key="marvin-fleet" label={fl} plain onPress={() => void openFleet($)} /> : null
    const under = beneath ? (
      <Box key="marvin-beneath" flexShrink={0}>
        {beneath}
      </Box>
    ) : null
    if (!m) {
      return (
        <Box flexDirection="row" alignItems="center">
          <Box key="marvin-segment" flexDirection={isRtl() ? 'row-reverse' : 'row'} alignItems="center" gap={1} flexShrink={1}>
            {fleetButton}
          </Box>
          {under}
        </Box>
      )
    }
    const isOpen = await isBandOpen($)
    const s = tr()
    // Show/Hide sits at the right end of the row, as the usage band's does: Show grows the band in
    // place with the tasks under the row, Hide folds it back. Per session, in `$.state`.
    const toggle = <Button key="marvin-show" label={isOpen ? s.tasks.hide : s.tasks.show} plain onPress={() => void toggleBand($)} />
    const crewButton = <Button key="marvin-agents" label={`×${m.crew}`} plain onPress={() => void togglePane($)} />
    const options = fits(m)

    // The terminal's element table is completed with an `Svg` that draws nothing: test the surface too.
    const ui = $.ui.resolve(e)
    const isDrawn = e.surface !== 'terminal' && 'Svg' in ui
    // About 8 CSS px a column; the count, Show/Hide and their gaps take the rest.
    const px = Math.max(100, Math.min(1600, room * 8 - 56 - toggleCells() * 8 - 16))

    // The body under the row, while shown: the tasks (or the last epic's summary, or the idle card).
    const body = async () => {
      if (!isOpen) return null
      const tm = await bodyModel($)
      if (isDrawn && 'Svg' in ui) {
        const { Svg } = ui
        const W = Math.max(260, Math.min(1600, (e.props.bodyColumns || 100) * 8 - 8))
        const b = tm ? bodySvg(W, tm) : idleBodySvg(W)
        const alt = tm ? `${tm.title}: ${tm.label}, ${tm.counts.done} ${s.tasks.done}, ${tm.counts.running} ${s.tasks.running}, ${tm.counts.waiting} ${s.tasks.waiting}` : s.tasks.idleHint
        // Keyed on a Box: a drawn Svg keeps no key of its own.
        return (
          <Box key="marvin-body" flexDirection="column">
            <Svg source={b.svg} alt={alt} width={W} height={b.height} />
          </Box>
        )
      }
      return bodyText(ui as Parameters<typeof bodyText>[0], tm, Math.max(4, Math.min(10, (e.props.maxRows || 10) - 2)))
    }
    const grown = async (row: RenderElement): Promise<RenderElement> => {
      const b = await body()
      return b ? (
        <Box flexDirection="column">
          {row}
          {b}
        </Box>
      ) : (
        row
      )
    }

    // Idle: one quiet row, the resting crab, `Marvin · idle`, the epic last finished, Show.
    if (m.isIdle) {
      const word = `${s.marvin} · ${s.tasks.idle}`
      const last = m.last ? `${s.tasks.last}: ${m.last}` : ''
      if (isDrawn && 'Svg' in ui) {
        const { Svg } = ui
        const idle = idleSvg(m, word, last, px)
        return grown(
          <Box key="marvin-row" flexDirection="row" alignItems="center">
            <Box key="marvin-segment" flexDirection={isRtl() ? 'row-reverse' : 'row'} alignItems="center" gap={1} flexShrink={1}>
              <Svg source={idle.svg} alt={[word, last].filter(Boolean).join(', ')} width={idle.width} height={H} />
              {fleetButton}
              {toggle}
            </Box>
            {under}
          </Box>,
        )
      }
      return grown(
        <Box key="marvin-row" flexDirection="row">
          <Box key="marvin-segment" flexDirection="row" gap={1} flexShrink={1}>
            <Text color={m.avatar.color} dimColor>
              {glyphOf(m.avatar.costume)}
            </Text>
            <Text dimColor>{word}</Text>
            {last ? (
              <Text dimColor wrap="truncate-end">
                {`· ${last}`}
              </Text>
            ) : null}
            {fleetButton}
            {toggle}
          </Box>
          {under}
        </Box>,
      )
    }

    if (isDrawn && 'Svg' in ui) {
      const { Svg } = ui
      const fit = options.find(o => svgNeed(m, o) <= px) ?? options.at(-1) ?? { title: '', label: '' }
      const alt = [fit.title, fit.label, m.active].filter(Boolean).join(', ')
      return grown(
        <Box key="marvin-row" flexDirection="row" alignItems="center">
          <Box key="marvin-segment" flexDirection={isRtl() ? 'row-reverse' : 'row'} alignItems="center" gap={1} flexShrink={1}>
            <Svg source={rowSvg(m, fit, px)} alt={alt || s.marvin} width={px} height={H} />
            {crewButton}
            {fleetButton}
            {toggle}
          </Box>
          {under}
        </Box>,
      )
    }

    const fit = options.find(o => termNeed(m, o) <= room) ?? options.at(-1) ?? { title: '', label: '' }
    const barW = Math.max(MIN_BAR, Math.min(30, room - termNeed(m, fit) + MIN_BAR))
    const color = m.isFinished ? DONE : ACCENT
    return grown(
      <Box key="marvin-row" flexDirection="row">
        <Box key="marvin-segment" flexDirection="row" gap={1} flexShrink={1}>
          <Text color={m.avatar.color}>{glyphOf(m.avatar.costume)}</Text>
          {fit.title ? <Text wrap="truncate-end">{fit.title}</Text> : null}
          {m.hasBar ? <Text color={color}>{barText(m.ratio, barW)}</Text> : null}
          {fit.label ? <Text bold>{fit.label}</Text> : null}
          {m.active ? (
            <Text dimColor wrap="truncate-end">
              {(fit.label || m.hasBar ? '· ' : '') + m.active}
            </Text>
          ) : null}
          {crewButton}
          {fleetButton}
          {toggle}
        </Box>
        {under}
      </Box>,
    )
  })
}
