import { atom, read, update } from 'claude-code'
import type { Elements, EngineInterface, On, RenderChildren } from 'claude-code'

import type { AgentRun, Flow, Gate, PlannedTask } from '../types'
import { resolveAvatar, tierColor } from './avatar'
import { glyphOf } from './costumes'
import { CRAB_SCALE, FONT, PANE_CSS, cells, crab, crabWidth, svg as crabSvg, endText, fitText, mx, startText, textWidth, xml } from './draw'
import { flowLabel, flowTitle, knownKeys, roundLabel, runKey, runTitle, taskStates, totalOf } from './flow'
import { bare, personaName } from './pane-svg'
import { tierOf } from './registry'
import { PANEL_DEFAULT, currentRegistry, isRtl, tierOfRun, tr } from './state'

// The band's body (0.3.1): Show at the right end of the progress row grows the band in place,
// the usage band's way, with the tasks behind `x/y` directly under the row; Hide folds it back.
// Small-caps labels, the running tasks as tiles with dotted step bars, what waits next, and the
// closed ones as a faded strip (the band's `x/y` counts them). The height is capped and any
// overflow is summarised. The toggle is per session (`panel.isBandOpen` in `$.state`).

const flow = atom({ plugin: 'marvin-progress', key: 'flow' } as const, null)
const agents = atom({ plugin: 'marvin-progress', key: 'agents' } as const, [])
const session = atom({ plugin: 'marvin-progress', key: 'session' } as const, { isMarvin: null })
const panel = atom({ plugin: 'marvin-progress', key: 'panel' } as const, PANEL_DEFAULT)

const ACCENT = '#8f8cf4'
const GREEN = '#3B9C5F'
const RED = '#D0453F'
const GREY = '#9a9a96'

export type TaskStatus = 'waiting' | 'running' | 'done'

/** One row of the Details view. */
export type TaskRow = {
  key: string
  /** '' for a key the plan never named (closed or worked on outside it). */
  title: string
  size?: PlannedTask['size']
  /** The planned persona, else the newest run's type; bare (no `marvin:`). */
  persona: string
  tier: string
  after: string[]
  status: TaskStatus
  /** A run for the task is running right now. */
  isLive: boolean
  /** The task's latest gate failed (a validator's FAIL bounced it to build, or a build errored). */
  isFailed: boolean
  gate?: Gate
  round: string
  /** The live run's own steps, when it reports them. */
  step?: { done: number; total: number; note?: string }
}

export type TasksModel = {
  title: string
  /** The band's own count: `2/6`, `Done`, or '' with nothing planned. */
  label: string
  done: number
  total: number
  isFinished: boolean
  counts: Record<TaskStatus, number>
  /** The items behind `x/y`: the plan, then keys closed outside it. */
  rows: TaskRow[]
  /** Keys worked on that the plan does not name: listed apart, never counted in `x/y`. */
  extra: TaskRow[]
  /**
   * The live runs, one row each: the very set the agents pane lists as Running. A run matched to a
   * task carries its key; one matched to none carries its own title and persona. `counts.running` is their number.
   */
  live: TaskRow[]
}

function rowOf(key: string, planned: PlannedTask | undefined, f: Flow | null, list: readonly AgentRun[], states: ReturnType<typeof taskStates>): TaskRow {
  const known = knownKeys(f)
  const runs = list.filter(r => runKey(r, known) === key)
  const st = states.find(s => s.key === key)
  const isClosed = !!f?.closed.includes(key)
  const status: TaskStatus = isClosed ? 'done' : st || runs.length ? 'running' : 'waiting'
  const live = runs.filter(r => r.status === 'running')
  const stepRun = status === 'running' ? live.filter(r => r.stepTotal).at(-1) : undefined
  const newest = runs.at(-1)
  const persona = planned?.persona ?? newest?.type ?? ''
  // The persona's tier as marvin publishes it; else the tier of a run of that very persona
  // (its model decides); a task worked on outside the plan takes its newest run's.
  const published = planned?.persona ? tierOf(planned.persona, '', currentRegistry()) : 'other'
  const own = planned?.persona ? runs.filter(r => r.type === planned.persona).at(-1) : newest
  const tier = published !== 'other' ? published : own ? tierOfRun(own) : 'other'
  return {
    key,
    title: planned?.title ?? '',
    ...(planned?.size ? { size: planned.size } : {}),
    persona: bare(persona),
    tier,
    after: planned?.after ?? [],
    status,
    isLive: status === 'running' && live.length > 0,
    isFailed: status === 'running' && st?.status === 'failed',
    ...(st && status === 'running' ? { gate: st.gate } : {}),
    round: st && status === 'running' ? roundLabel(st) : '',
    ...(stepRun?.stepTotal ? { step: { done: Math.min(stepRun.stepTotal, stepRun.stepDone ?? 0), total: stepRun.stepTotal, ...(stepRun.stepNote ? { note: stepRun.stepNote } : {}) } } : {}),
  }
}

/** One live run as a row of the Running column: its task's key when matched, else its own title. */
function liveRow(a: AgentRun, f: Flow | null, known: ReadonlySet<string>, states: ReturnType<typeof taskStates>): TaskRow {
  const key = runKey(a, known)
  const st = key ? states.find(s => s.key === key) : undefined
  return {
    key: key ?? '',
    title: runTitle(a, key) || f?.tasks.find(t => t.key === key)?.title || '',
    persona: bare(a.type),
    tier: tierOfRun(a),
    after: [],
    status: 'running',
    isLive: true,
    isFailed: false,
    ...(a.gate ? { gate: a.gate } : {}),
    round: st ? roundLabel(st) : '',
    ...(a.stepTotal ? { step: { done: Math.min(a.stepTotal, a.stepDone ?? 0), total: a.stepTotal, ...(a.stepNote ? { note: a.stepNote } : {}) } } : {}),
  }
}

/** What the band's details show, or null when the session has no progress to show. */
export function tasksModel(f: Flow | null, list: readonly AgentRun[], isMarvin: boolean): TasksModel | null {
  const states = isMarvin ? taskStates(list, f) : []
  const known = knownKeys(f)
  // Live: running, and not on a task reported closed; the agents pane's Running, the band's crew.
  const liveRuns = list.filter(a => a.status === 'running' && !(f?.closed ?? []).includes(runKey(a, known) ?? ''))
  // Without a flow, a Marvin session still shows its live runs; anywhere else there is nothing to show.
  if (!f && states.length === 0 && (!isMarvin || liveRuns.length === 0)) return null
  const planned = f?.tasks ?? []
  const named = new Set(planned.map(t => t.key))
  const rows = [
    ...planned.map(t => rowOf(t.key, t, f, list, states)),
    ...(f?.closed ?? []).filter(k => !named.has(k)).map(k => rowOf(k, undefined, f, list, states)),
  ]
  const counted = new Set(rows.map(r => r.key))
  const live = liveRuns.map(a => liveRow(a, f, known, states))
  const liveKeys = new Set(live.map(r => r.key).filter(Boolean))
  const extra = states.filter(s => !counted.has(s.key) && !liveKeys.has(s.key)).map(s => rowOf(s.key, undefined, f, list, states))
  // Done counts tasks, running counts live runs (as the agents pane does), waiting the open tasks no run is on.
  const counts = { done: rows.filter(r => r.status === 'done').length, running: live.length, waiting: rows.filter(r => r.status !== 'done' && !r.isLive).length }
  return {
    title: f ? flowTitle(f) : '',
    label: flowLabel(f, tr().done),
    done: f?.done ?? 0,
    total: f ? totalOf(f) : 0,
    isFinished: !!f?.isFinished,
    counts,
    rows,
    extra,
    live,
  }
}

/** `developer-small · small`, the persona's tier left out where none is known. */
export const personaOf = (r: TaskRow): string => (r.persona ? personaName(r.persona, r.tier) : '')

/** What a row's second line says after the persona: the gate and round while it runs, its blockers while it waits. */
export const rowMeta = (r: TaskRow): string => {
  const s = tr().tasks
  if (r.status === 'running' && r.gate) return [r.isFailed ? `${r.gate} ✗` : r.gate, r.round].filter(Boolean).join(' ')
  if (r.status === 'waiting' && r.after.length) return `${s.after} ${r.after.join(', ')}`
  return ''
}

export const stepLabel = (r: TaskRow): string => (r.step ? `${r.step.done}/${r.step.total}${r.step.note ? ` · ${r.step.note}` : ''}` : '')

const svgOf = (W: number, H: number, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${PANE_CSS}${body}</svg>`

// ---------------------------------------------------------------------------
// The band's own toggle: Show grows the band in place with the body below, Hide folds it.

/** Shows the band's body, or hides it when shown; true when it ends up shown. */
export async function toggleBand($: EngineInterface): Promise<boolean> {
  const next = await update($, panel, p => ({ ...p, isBandOpen: !p.isBandOpen }))
  return !!next.isBandOpen
}

/** Whether the band's body is shown (per session, in `$.state`). */
export async function isBandOpen($: EngineInterface): Promise<boolean> {
  return (await read($, panel)).isBandOpen === true
}

/** Cells the band's Show/Hide button takes, its frame included: the wider label, so the row does not shift. */
export const toggleCells = (): number => Math.max(cells(tr().tasks.show), cells(tr().tasks.hide)) + 2

// ---------------------------------------------------------------------------
// Desktop: one drawing under the row, the usage band's language. Columns split by thin rules,
// each headed by a small-caps label: the epic's count with a dot per task, the running
// tasks as tiles with dotted step bars, then what waits and a faded strip of what closed.

const caps = (W: number, x: number, y: number, text: string, w: number): string =>
  `<text class="s" ${startText(W, x, y)} font-family="${FONT}" font-size="9.5" font-weight="700" letter-spacing="0.9">${xml(fitText(text.toLocaleUpperCase(), 10.5, w))}</text>`

const dotColor = (r: TaskRow): string => (r.status === 'done' ? GREEN : r.isFailed ? RED : r.status === 'running' ? ACCENT : '')

/** A dotted bar: `n` dots, the first `filled` in `color`, the rest the track's grey. */
const dots = (W: number, x: number, y: number, n: number, colorOf: (i: number) => string, gap = 6.5, r = 2.1): string =>
  Array.from({ length: n }, (_, i) => {
    const c = colorOf(i)
    return `<circle${c ? '' : ' class="k"'} cx="${mx(W, x + r + i * gap).toFixed(1)}" cy="${y}" r="${r}"${c ? ` fill="${c}"` : ''}/>`
  }).join('')

const more = (W: number, x: number, y: number, n: number, word: string): string =>
  n > 0 ? `<text class="m" ${startText(W, x, y)} font-family="${FONT}" font-size="11">+${n} ${xml(word)}</text>` : ''

const MAX_TILES = 3
const MAX_STRIP = 8

/** The Running column: the live runs, as the agents pane lists them. */
const runningFirst = (m: TasksModel): TaskRow[] => m.live

/** Up next: the open tasks no run is on, those already in progress (between gates) first. */
const openTasks = (m: TasksModel): TaskRow[] => {
  const open = m.rows.filter(r => r.status !== 'done' && !r.isLive)
  return [...open.filter(r => r.status === 'running'), ...open.filter(r => r.status === 'waiting')]
}
const MAX_LINES = 3
const TILE_H = 38

function progressColumn(W: number, x: number, w: number, m: TasksModel): { svg: string; h: number } {
  const s = tr().tasks
  const count = m.label === tr().done ? `${m.done}/${m.total}` : m.label || '—'
  const color = m.isFinished ? GREEN : ACCENT
  const n = Math.min(Math.max(m.total, m.rows.length), 24)
  const caption = m.isFinished ? s.finished : `${m.counts.done} ${s.done} · ${m.counts.running} ${s.running} · ${m.counts.waiting} ${s.waiting}`
  const svg = `${caps(W, x, 12, m.isFinished ? s.lastEpic : s.progress, w)}
<text ${startText(W, x, 44, false)} font-family="${FONT}" font-size="26" font-weight="700" font-variant-numeric="tabular-nums" fill="${color}">${xml(count)}</text>
<text class="m" ${startText(W, x + textWidth(count, 26) + 6, 44)} font-family="${FONT}" font-size="12">${xml(s.tasksWord)}</text>
${dots(W, x, 58, n, i => (m.rows[i] ? dotColor(m.rows[i]!) : m.isFinished ? GREEN : ''), Math.min(6.5, (w - 6) / Math.max(1, n)))}
<text class="m" ${startText(W, x, 76)} font-family="${FONT}" font-size="10.5">${xml(fitText(caption, 10.5, w))}</text>`
  return { svg, h: 80 }
}

function runningTile(W: number, x: number, y: number, w: number, r: TaskRow): string {
  const head = personaOf(r)
  const headW = head ? Math.min(textWidth(head, 10.5) + 8, w * 0.4) : 0
  const keyW = r.key ? textWidth(r.key, 11) + 6 : 0
  const titleW = Math.max(0, w - 12 - keyW - headW)
  const stepN = r.step ? Math.min(r.step.total, 12) : 0
  const filled = r.step ? Math.round((stepN * r.step.done) / Math.max(1, r.step.total)) : 0
  const after = r.step ? stepLabel(r) : rowMeta(r)
  const afterX = x + 12 + (stepN ? stepN * 6.5 + 6 : 0)
  return `<g data-state="running${r.isLive ? ' live' : ''}${r.isFailed ? ' failed' : ''}">
<circle${r.isLive ? ' class="live"' : ''} cx="${mx(W, x + 4)}" cy="${y + 8}" r="3.5" fill="${r.isFailed ? RED : ACCENT}"${r.isLive ? '' : ' opacity="0.55"'}/>
<text class="s" ${startText(W, x + 12, y + 12, false)} font-family="${FONT}" font-size="11" font-weight="600" font-variant-numeric="tabular-nums">${xml(r.key)}</text>
<text class="t" ${startText(W, x + 12 + keyW, y + 12)} font-family="${FONT}" font-size="12.5" font-weight="600">${xml(fitText(r.title || r.key, 12.5, titleW))}</text>
${head ? `<text ${endText(W, x + w, y + 12, true)} font-family="${FONT}" font-size="10.5" fill="${tierColor(r.tier)}">${xml(fitText(head, 10.5, headW - 8))}</text>` : ''}
${stepN ? dots(W, x + 12, y + 26, stepN, i => (i < filled ? ACCENT : '')) : ''}
${after ? `<text class="m" ${startText(W, afterX, y + 30)} font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${xml(fitText(after, 11, Math.max(0, x + w - afterX)))}</text>` : ''}
</g>`
}

function runningColumn(W: number, x: number, w: number, m: TasksModel): { svg: string; h: number } {
  const s = tr().tasks
  const running = runningFirst(m)
  const shown = running.slice(0, MAX_TILES)
  const tiles = shown.map((r, i) => runningTile(W, x, 22 + i * TILE_H, w, r)).join('')
  const empty = running.length === 0 ? `<text class="m" ${startText(W, x, 38)} font-family="${FONT}" font-size="12">${xml(s.nothingRunning)}</text>` : ''
  const y = 22 + shown.length * TILE_H
  const svg = `${caps(W, x, 12, `${s.running} · ${running.length}`, w)}${tiles}${empty}${more(W, x, y + 10, running.length - shown.length, s.more)}`
  return { svg, h: Math.max(44, y + (running.length > shown.length ? 14 : 0)) }
}

const line = (W: number, x: number, y: number, w: number, r: TaskRow, faded: boolean): string => {
  const mark =
    r.status === 'done'
      ? `<path d="M${mx(W, x)} ${y - 4}l2.6 2.7 4.8-5.2" fill="none" stroke="${GREEN}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`
      : r.status === 'running'
        ? `<circle cx="${mx(W, x + 4)}" cy="${y - 4}" r="3.4" fill="none" stroke="${ACCENT}" stroke-width="1.5"/><path d="M${mx(W, x + 4)} ${y - 7.4}a3.4 3.4 0 0 1 0 6.8z" fill="${ACCENT}"/>`
        : `<circle cx="${mx(W, x + 4)}" cy="${y - 4}" r="3.4" fill="none" stroke="${GREY}" stroke-width="1.2" stroke-dasharray="1.8 1.8"/>`
  const keyW = textWidth(r.key, 11) + 6
  return `<g data-state="${r.status}"${faded ? ' opacity="0.5"' : ''}>${mark}<text class="s" ${startText(W, x + 13, y, false)} font-family="${FONT}" font-size="11" font-weight="600">${xml(r.key)}</text><text class="t" ${startText(W, x + 13 + keyW, y)} font-family="${FONT}" font-size="11.5">${xml(fitText(r.title, 11.5, Math.max(0, w - 13 - keyW)))}</text></g>`
}

function queueColumn(W: number, x: number, w: number, m: TasksModel): { svg: string; h: number } {
  const s = tr().tasks
  const waiting = openTasks(m)
  const done = m.rows.filter(r => r.status === 'done')
  const parts: string[] = []
  let y = 12
  if (waiting.length || !done.length) {
    parts.push(caps(W, x, y, `${s.upNext} · ${waiting.length}`, w))
    const shown = waiting.slice(0, MAX_LINES)
    shown.forEach((r, i) => parts.push(line(W, x, y + 17 + i * 16, w, r, false)))
    y += 17 + shown.length * 16
    if (waiting.length > shown.length) {
      parts.push(more(W, x, y, waiting.length - shown.length, s.more))
      y += 14
    }
    y += 12
  }
  if (done.length) {
    // Done collapses to a faded strip of ticked keys: x/y already counts them.
    parts.push(caps(W, x, y, `${s.done} · ${done.length}`, w))
    let cx = x
    let n = 0
    const strip: string[] = []
    for (const r of done) {
      const itemW = textWidth(r.key, 11) + 20
      if (cx + itemW > x + w - 30) break
      strip.push(`<path d="M${mx(W, cx)} ${y + 13}l2.6 2.7 4.8-5.2" fill="none" stroke="${GREEN}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><text class="s" ${startText(W, cx + 11, y + 17, false)} font-family="${FONT}" font-size="11">${xml(r.key)}</text>`)
      cx += itemW
      n++
    }
    parts.push(`<g data-state="done" opacity="0.5">${strip.join('')}</g>${done.length > n ? `<text class="m" ${startText(W, cx, y + 17)} font-family="${FONT}" font-size="11">+${done.length - n}</text>` : ''}`)
    y += 22
  }
  return { svg: parts.join('\n'), h: y }
}

/** A finished epic's summary column: every task ticked, a few listed, the rest counted. */
function doneColumn(W: number, x: number, w: number, m: TasksModel): { svg: string; h: number } {
  const s = tr().tasks
  const done = m.rows.filter(r => r.status === 'done')
  const per = Math.max(1, Math.min(2, Math.floor(w / 220)))
  const colW = (w - (per - 1) * 16) / per
  const shown = done.slice(0, MAX_LINES * per)
  const items = shown.map((r, i) => line(W, x + (i % per) * (colW + 16), 29 + Math.floor(i / per) * 16, colW, r, false)).join('')
  const y = 29 + Math.ceil(shown.length / per) * 16 - 4
  return { svg: `${caps(W, x, 12, `${s.done} · ${done.length}`, w)}${items}${more(W, x, y + 12, done.length - shown.length, s.more)}`, h: y + (done.length > shown.length ? 16 : 4) }
}

const PAD = 14
const GAP = 22

/** The band's body on the desktop: columns by width, the tallest setting the height (capped). */
export function bodySvg(W: number, m: TasksModel): { svg: string; height: number } {
  const finished = m.isFinished && m.counts.running === 0
  type Col = (W: number, x: number, w: number, m: TasksModel) => { svg: string; h: number }
  const cols: { fn: Col; w: number }[] = []
  const inner = W - 2
  if (finished) {
    cols.push({ fn: progressColumn, w: Math.min(190, inner * 0.32) }, { fn: doneColumn, w: 0 })
  } else if (inner >= 620) {
    cols.push({ fn: progressColumn, w: 170 }, { fn: runningColumn, w: 0 }, { fn: queueColumn, w: Math.round(inner * 0.3) })
  } else if (inner >= 400) {
    cols.push({ fn: runningColumn, w: 0 }, { fn: queueColumn, w: Math.round(inner * 0.42) })
  } else {
    cols.push({ fn: runningColumn, w: 0 })
  }
  const fixed = cols.reduce((a, c) => a + c.w, 0) + GAP * (cols.length - 1)
  const flex = Math.max(120, inner - fixed)
  let x = 1
  const drawn = cols.map((c, i) => {
    const w = c.w || flex
    const out = c.fn(W, x, w, m)
    const rule = i > 0 ? `<line class="ln" x1="${mx(W, x - GAP / 2)}" y1="${PAD - 2}" x2="${mx(W, x - GAP / 2)}" y2="__H__"/>` : ''
    x += w + GAP
    return { svg: `${rule}<g transform="translate(0,${PAD})">${out.svg}</g>`, h: out.h }
  })
  const height = Math.min(170, Math.max(...drawn.map(d => d.h)) + PAD + 10)
  const body = drawn.map(d => d.svg).join('\n').replace(/__H__/g, String(height - 8))
  return { svg: svgOf(W, height, `<line class="ln" x1="0" y1="0.5" x2="${W}" y2="0.5"/>\n<g data-body="1">${body}</g>`), height }
}

/** The idle body (a Marvin session with nothing reported yet): the resting conductor and a hint. */
export function idleBodySvg(W: number): { svg: string; height: number } {
  const s = tr().tasks
  const avatar = resolveAvatar('', 'orchestrator', currentRegistry())
  const x = crabWidth(CRAB_SCALE) + 14
  const height = 64
  return {
    svg: crabSvg(
      W,
      height,
      `<line class="ln" x1="0" y1="0.5" x2="${W}" y2="0.5"/><g data-idle="1">${crab(mx(W, 0, crabWidth(CRAB_SCALE)), 16, avatar, false, false, CRAB_SCALE, isRtl())}
${caps(W, x, 26, `${tr().marvin} · ${s.idle}`, W - x)}
<text class="t" ${startText(W, x, 46)} font-family="${FONT}" font-size="12.5">${xml(fitText(s.idleHint, 12.5, W - x))}</text></g>`,
    ),
    height,
  }
}

// ---------------------------------------------------------------------------
// Terminal and mobile: the same body in text rows, capped to the band's room.

type Ink = Pick<Elements['terminal'], 'Box' | 'Text'>

const textDots = (done: number, total: number): string => {
  const n = Math.min(total, 10)
  const f = Math.round((n * done) / Math.max(1, total))
  return '●'.repeat(f) + '·'.repeat(Math.max(0, n - f))
}

export function bodyText(ui: Ink, m: TasksModel | null, budget: number) {
  const { Box, Text } = ui
  const s = tr().tasks
  const label = (t: string) => (
    <Text dimColor bold>
      {t.toLocaleUpperCase()}
    </Text>
  )
  if (!m) {
    const conductor = resolveAvatar('', 'orchestrator', currentRegistry())
    return (
      <Box key="marvin-body" flexDirection="column">
        <Text wrap="truncate-end">
          <Text color={conductor.color}>{glyphOf(conductor.costume)}</Text>
          <Text dimColor>{` ${s.idleHint}`}</Text>
        </Text>
      </Box>
    )
  }
  const lines: RenderChildren[] = []
  const strip = (rows: readonly TaskRow[], mark: string, color: string, dim: boolean) => [
    ...rows.slice(0, MAX_STRIP).map(r => (
      <Text key={`${mark}-${r.key}`} color={color} dimColor={dim}>
        {`${mark} ${r.key}  `}
      </Text>
    )),
    ...(rows.length > MAX_STRIP ? [<Text key={`${mark}-more`} dimColor>{`+${rows.length - MAX_STRIP}`}</Text>] : []),
  ]
  if (m.isFinished && m.counts.running === 0) {
    const done = m.rows.filter(r => r.status === 'done')
    lines.push(
      <Text key="last" wrap="truncate-end">
        {label(s.lastEpic)}
        <Text color="green" bold>{`  ✓ ${m.done}/${m.total}`}</Text>
        <Text dimColor>{`  ${m.title}`}</Text>
      </Text>,
      <Text key="done" wrap="truncate-end">
        {label(`${s.done} · ${done.length}`)}
        {'  '}
        {strip(done, '✓', 'green', false)}
      </Text>,
    )
  } else {
    const running = runningFirst(m)
    const waiting = openTasks(m)
    const done = m.rows.filter(r => r.status === 'done')
    // Two rows go to the queue and the done strip; each running task takes two of the rest.
    const tiles = Math.max(1, Math.min(MAX_TILES, Math.floor((budget - 3) / 2)))
    lines.push(<Text key="run-h">{label(`${s.running} · ${running.length}`)}</Text>)
    if (running.length === 0) lines.push(<Text key="run-none" dimColor>{`  ${s.nothingRunning}`}</Text>)
    for (const r of running.slice(0, tiles)) {
      const head = personaOf(r)
      lines.push(
        <Text key={`run-${r.key}`} wrap="truncate-end">
          <Text color={r.isFailed ? 'red' : ACCENT}>{r.isLive ? '● ' : '◐ '}</Text>
          <Text bold>{r.key}</Text>
          {` ${r.title}`}
          {head ? <Text color={tierColor(r.tier)}>{` · ${head}`}</Text> : null}
        </Text>,
        <Text key={`run-${r.key}-2`} wrap="truncate-end">
          {'  '}
          {r.step ? <Text color={ACCENT}>{textDots(r.step.done, r.step.total)}</Text> : null}
          <Text dimColor>{r.step ? ` ${stepLabel(r)}` : rowMeta(r)}</Text>
        </Text>,
      )
    }
    if (running.length > tiles) lines.push(<Text key="run-more" dimColor>{`  +${running.length - tiles} ${s.more}`}</Text>)
    lines.push(
      <Text key="next" wrap="truncate-end">
        {label(`${s.upNext} · ${waiting.length}`)}
        {'  '}
        {waiting.slice(0, MAX_LINES).map(r => (
          <Text key={`w-${r.key}`}>
            {r.status === 'running' ? <Text color={ACCENT}>◐ </Text> : <Text dimColor>○ </Text>}
            {`${r.key} ${r.title}   `}
          </Text>
        ))}
        {waiting.length > MAX_LINES ? <Text dimColor>{`+${waiting.length - MAX_LINES} ${s.more}`}</Text> : null}
      </Text>,
    )
    if (done.length) {
      lines.push(
        <Text key="done" wrap="truncate-end">
          {label(`${s.done} · ${done.length}`)}
          {'  '}
          {strip(done, '✓', 'green', true)}
        </Text>,
      )
    }
  }
  return (
    <Box key="marvin-body" flexDirection="column">
      {lines}
    </Box>
  )
}

/** What the band's body shows: the tasks model, or null for the idle card (a Marvin session, nothing reported). */
export async function bodyModel($: EngineInterface): Promise<TasksModel | null> {
  return tasksModel(await read($, flow), await read($, agents), (await read($, session)).isMarvin === true)
}

export function registerTasks(on: On): void {
  // `/marvin-tasks` shows or hides the band's body, as its Show/Hide button does.
  on('command.run', { command: 'marvin-tasks' }, async ($, e) => {
    const s = tr().tasks
    const arg = (e.args ?? '').trim()
    if (arg === 'open' || arg === 'show') {
      if (!(await isBandOpen($))) await toggleBand($)
      return { text: s.opened }
    }
    return { text: (await toggleBand($)) ? s.opened : s.closed }
  })
}

