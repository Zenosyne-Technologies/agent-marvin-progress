import { atom, read } from 'claude-code'
import type { Elements, EngineInterface, On } from 'claude-code'

import type { AgentRun, Flow, Gate, PlannedTask } from '../types'
import { resolveAvatar, tierColor } from './avatar'
import { glyphOf } from './costumes'
import { CRAB_SCALE, FONT, PANE_CSS, cells, crab, crabWidth, svg as crabSvg, ctxBar, endText, fitText, mx, startText, textWidth, xml } from './draw'
import { flowLabel, flowTitle, roundLabel, taskStates, totalOf } from './flow'
import { bare, personaName } from './pane-svg'
import { tierOf } from './registry'
import { currentRegistry, isRtl, refreshRegistry, tierOfRun, tr } from './state'

// The Details view (0.3.0): the items behind the band's `x/y`, one row per planned task in
// the plan's order (closed ones checked and faded: the band itself drops them), each with its state (waiting, running, done), key, title, size and
// persona, and the live run's step bar and note. A pane opened from the band's Details
// button (or `/marvin-tasks`) with a dialog's manners: it takes the keyboard and Escape
// closes it. The hooks API has no true modal; this is the closest it offers.

const flow = atom({ plugin: 'marvin-progress', key: 'flow' } as const, null)
const agents = atom({ plugin: 'marvin-progress', key: 'agents' } as const, [])
const session = atom({ plugin: 'marvin-progress', key: 'session' } as const, { isMarvin: null })

export const TASKS_PANE = 'marvin-tasks'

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
}

const runsOf = (list: readonly AgentRun[], key: string): AgentRun[] => list.filter(r => r.link?.key === key)

function rowOf(key: string, planned: PlannedTask | undefined, f: Flow | null, list: readonly AgentRun[], states: ReturnType<typeof taskStates>): TaskRow {
  const runs = runsOf(list, key)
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

/** What the Details view lists, or null when the session has no progress to show. */
export function tasksModel(f: Flow | null, list: readonly AgentRun[], isMarvin: boolean): TasksModel | null {
  const states = isMarvin ? taskStates(list, f) : []
  if (!f && states.length === 0) return null
  const planned = f?.tasks ?? []
  const named = new Set(planned.map(t => t.key))
  const rows = [
    ...planned.map(t => rowOf(t.key, t, f, list, states)),
    ...(f?.closed ?? []).filter(k => !named.has(k)).map(k => rowOf(k, undefined, f, list, states)),
  ]
  const counted = new Set(rows.map(r => r.key))
  const extra = states.filter(s => !counted.has(s.key)).map(s => rowOf(s.key, undefined, f, list, states))
  const counts = { done: 0, running: 0, waiting: 0 }
  for (const r of rows) counts[r.status]++
  return {
    title: f ? flowTitle(f) : '',
    label: flowLabel(f, tr().done),
    done: f?.done ?? 0,
    total: f ? totalOf(f) : 0,
    isFinished: !!f?.isFinished,
    counts,
    rows,
    extra,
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

const statusWord = (r: TaskRow): string => {
  const s = tr().tasks
  return r.isFailed ? s.failed : s[r.status]
}

// ---------------------------------------------------------------------------
// Desktop: a header drawing (title, the count, a bar with one segment per task, the legend)
// and one drawing per task row, as the agents pane draws its rows.

const svgOf = (W: number, H: number, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${PANE_CSS}${body}</svg>`

const segColor = (r: TaskRow): { fill: string; cls: string; opacity: number } => {
  if (r.status === 'done') return { fill: GREEN, cls: '', opacity: 1 }
  if (r.isFailed) return { fill: RED, cls: '', opacity: 1 }
  if (r.status === 'running') return { fill: ACCENT, cls: r.isLive ? ' class="live"' : '', opacity: r.isLive ? 1 : 0.55 }
  return { fill: '', cls: ' class="k"', opacity: 1 }
}

export const headerHeightOf = (m: TasksModel): number => (m.title ? 92 : 66)

export function tasksHeaderSvg(W: number, m: TasksModel): string {
  const s = tr().tasks
  const top = m.title ? 26 : 0
  const count = m.isFinished ? s.finished : m.label
  const countW = count ? textWidth(count, 20) + 4 : 0
  const title = m.title ? fitText(m.title, 14, Math.max(40, W - countW - 16)) : ''
  // One segment per counted task (at least the total), drawn in plan order.
  const n = Math.max(m.total, m.rows.length, 1)
  const gap = n > 40 ? 1 : 3
  const segW = Math.max(1, (W - gap * (n - 1)) / n)
  const segs = Array.from({ length: n }, (_, i) => {
    const r = m.rows[i]
    const c = r ? segColor(r) : m.isFinished ? { fill: GREEN, cls: '', opacity: 1 } : { fill: '', cls: ' class="k"', opacity: 1 }
    const x = i * (segW + gap)
    return `<rect${c.cls} x="${mx(W, x, segW).toFixed(1)}" y="${top + 12}" width="${segW.toFixed(1)}" height="8" rx="${Math.min(4, segW / 2).toFixed(1)}"${c.fill ? ` fill="${c.fill}"` : ''}${c.opacity < 1 ? ` opacity="${c.opacity}"` : ''} data-state="${r ? r.status : 'none'}"/>`
  }).join('')
  // The legend: one dot per state, its count beside it.
  const items: [string, string, number][] = [
    [GREEN, s.done, m.counts.done],
    [ACCENT, s.running, m.counts.running],
    ['', s.waiting, m.counts.waiting],
  ]
  let x = 0
  const legend = items
    .map(([c, word, k]) => {
      const label = `${k} ${word}`
      const dot = c ? `<circle cx="${mx(W, x + 4)}" cy="${top + 37}" r="4" fill="${c}"/>` : `<circle cx="${mx(W, x + 4)}" cy="${top + 37}" r="3.4" fill="none" stroke="${GREY}" stroke-width="1.3"/>`
      const out = `${dot}<text class="s" ${startText(W, x + 13, top + 41)} font-family="${FONT}" font-size="11.5" font-variant-numeric="tabular-nums">${xml(label)}</text>`
      x += 13 + textWidth(label, 11.5) + 16
      return out
    })
    .join('')
  const H = headerHeightOf(m)
  return svgOf(
    W,
    H,
    `${title ? `<text class="t" ${startText(W, 0, 17)} font-family="${FONT}" font-size="14" font-weight="600">${xml(title)}</text>` : ''}
${count ? `<text ${endText(W, W, m.title ? 20 : top + 2 + 20)} font-family="${FONT}" font-size="20" font-weight="700" font-variant-numeric="tabular-nums" fill="${m.isFinished ? GREEN : ACCENT}">${xml(count)}</text>` : ''}
${segs}${legend}
<line class="ln" x1="0" y1="${H - 0.5}" x2="${W}" y2="${H - 0.5}"/>`,
  )
}

const ICON_X = 11
const TEXT_X = 30

const icon = (W: number, r: TaskRow, y: number): string => {
  const x = mx(W, ICON_X)
  if (r.status === 'done')
    return `<circle cx="${x}" cy="${y}" r="9" fill="${GREEN}"/><path d="M${x - 4} ${y}l2.8 2.9 5.2-5.6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
  if (r.isFailed)
    return `<circle cx="${x}" cy="${y}" r="9" fill="${RED}"/><path d="M${x - 3} ${y - 3}l6 6M${x + 3} ${y - 3}l-6 6" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`
  if (r.status === 'running')
    return `<circle cx="${x}" cy="${y}" r="8.2" fill="none" stroke="${ACCENT}" stroke-width="1.6"${r.isLive ? '' : ' opacity="0.6"'}/><circle${r.isLive ? ' class="live"' : ''} cx="${x}" cy="${y}" r="3.6" fill="${ACCENT}"${r.isLive ? '' : ' opacity="0.6"'}/>`
  return `<circle cx="${x}" cy="${y}" r="8.2" fill="none" stroke="${GREY}" stroke-width="1.4" stroke-dasharray="2.2 2.4"/>`
}

export const rowHeight = (r: TaskRow): number => (r.step ? 64 : 46)

export function taskRowSvg(W: number, r: TaskRow): string {
  const H = rowHeight(r)
  const textW = W - TEXT_X - 4
  // The size chip at the trailing edge of the first line.
  const chip = r.size ? r.size.toUpperCase() : ''
  const chipW = chip ? textWidth(chip, 10) + 12 : 0
  const keyW = textWidth(r.key, 11.5) + 8
  const titleRoom = Math.max(0, textW - keyW - (chip ? chipW + 8 : 0))
  const isDone = r.status === 'done'
  const head = personaOf(r)
  const meta = rowMeta(r)
  const headW = head ? Math.min(textWidth(head, 11.5), textW) : 0
  const metaRoom = Math.max(0, textW - headW - 14)
  const step = stepLabel(r)
  const barW = Math.min(140, Math.max(60, textW * 0.3))
  const fillW = r.step ? Math.round((barW * r.step.done) / Math.max(1, r.step.total)) : 0
  return svgOf(
    W,
    H,
    `<g data-state="${r.status}${r.isFailed ? ' failed' : ''}${r.isLive ? ' live' : ''}">
${icon(W, r, 17)}
<g${isDone ? ' opacity="0.5"' : ''}>
<text class="s" ${startText(W, TEXT_X, 21, false)} font-family="${FONT}" font-size="11.5" font-weight="600" font-variant-numeric="tabular-nums">${xml(r.key)}</text>
${r.title ? `<text class="${isDone ? 's' : 't'}" ${startText(W, TEXT_X + keyW, 21)} font-family="${FONT}" font-size="13" font-weight="${isDone ? 500 : 600}">${xml(fitText(r.title, 13, titleRoom))}</text>` : ''}
${chip ? `<rect class="k" x="${mx(W, W - chipW - 2, chipW)}" y="8" width="${chipW}" height="17" rx="8.5"/><text class="s" x="${mx(W, W - chipW / 2 - 2)}" y="20.5" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="700">${chip}</text>` : ''}
<text ${startText(W, TEXT_X, 38)} font-family="${FONT}" font-size="11.5">${head ? `<tspan fill="${tierColor(r.tier)}">${xml(fitText(head, 11.5, textW))}</tspan>` : ''}${meta && metaRoom > 30 ? `<tspan class="m">${head ? '  ·  ' : ''}${xml(fitText(meta, 11.5, metaRoom))}</tspan>` : ''}</text>
${
  r.step
    ? `<rect class="k" x="${mx(W, TEXT_X, barW)}" y="48" width="${barW}" height="5" rx="2.5"/><rect x="${mx(W, TEXT_X, fillW)}" y="48" width="${fillW}" height="5" rx="2.5" fill="${ACCENT}"/>
<text class="s" ${startText(W, TEXT_X + barW + 10, 53)} font-family="${FONT}" font-size="11.5" font-variant-numeric="tabular-nums">${xml(fitText(step, 11.5, Math.max(0, textW - barW - 10)))}</text>`
    : ''
}
</g>
</g>
<line class="ln" x1="${mx(W, TEXT_X, W - TEXT_X)}" y1="${H - 0.5}" x2="${mx(W, W, 0)}" y2="${H - 0.5}"/>`,
  )
}

// ---------------------------------------------------------------------------
// Terminal and mobile: the same view in text rows.

type Ink = Pick<Elements['terminal'], 'Box' | 'Text'>

const glyph = (r: TaskRow): { mark: string; color: string } =>
  r.status === 'done' ? { mark: '✓', color: 'green' } : r.isFailed ? { mark: '✗', color: 'red' } : r.status === 'running' ? { mark: r.isLive ? '●' : '◐', color: ACCENT } : { mark: '○', color: 'gray' }

function textRow(ui: Ink, r: TaskRow, cols: number) {
  const { Box, Text } = ui
  const g = glyph(r)
  const isDone = r.status === 'done'
  const head = personaOf(r)
  const meta = rowMeta(r)
  const barW = Math.max(6, Math.min(16, cols - 30))
  return (
    <Box key={`task-${r.key}`} flexDirection="column">
      <Box flexDirection="row" gap={1}>
        <Text color={g.color}>{g.mark}</Text>
        {isDone ? <Text dimColor>{r.key}</Text> : <Text bold>{r.key}</Text>}
        {r.title ? (
          <Text wrap="truncate-end" dimColor={isDone}>
            {r.title}
          </Text>
        ) : null}
        {r.size ? <Text dimColor>{`[${r.size}]`}</Text> : null}
      </Box>
      {head || meta ? (
        <Text wrap="truncate-end">
          {'  '}
          {head ? isDone ? <Text dimColor>{head}</Text> : <Text color={tierColor(r.tier)}>{head}</Text> : null}
          {meta ? <Text dimColor>{`${head ? ' · ' : ''}${meta}`}</Text> : null}
        </Text>
      ) : null}
      {r.step ? (
        <Text wrap="truncate-end">
          {'  '}
          <Text color={ACCENT}>{ctxBar((100 * r.step.done) / Math.max(1, r.step.total), barW)}</Text>
          <Text dimColor>{` ${stepLabel(r)}`}</Text>
        </Text>
      ) : null}
    </Box>
  )
}

// ---------------------------------------------------------------------------

/** The rows the view wants above the prompt: its header and two or three lines a task. */
const rowsWanted = (m: TasksModel | null): number =>
  !m ? 4 : Math.min(40, 4 + [...m.rows, ...m.extra].reduce((n, r) => n + 2 + (r.step ? 1 : 0), 0) + (m.extra.length ? 1 : 0))

/** Opens the Details view with a dialog's manners (it takes the keys; Escape closes it). */
export async function openTasks($: EngineInterface): Promise<void> {
  const m = tasksModel(await read($, flow), await read($, agents), (await read($, session)).isMarvin === true)
  await $.ui.open({ id: TASKS_PANE, title: tr().tasks.pane, focus: true, closeOnEscape: true, rows: rowsWanted(m), columns: 64 })
}

/** Opens the Details view, or closes it when it is up; true when it ends up open. */
export async function toggleTasks($: EngineInterface): Promise<boolean> {
  if ((await $.ui.panes()).some(p => p.id === TASKS_PANE)) {
    await $.ui.close({ id: TASKS_PANE })
    return false
  }
  await openTasks($)
  return true
}

export function registerTasks(on: On): void {
  on('command.run', { command: 'marvin-tasks' }, async ($, e) => {
    const s = tr().tasks
    if ((e.args ?? '').trim() === 'open') {
      await openTasks($)
      return { text: s.opened }
    }
    return { text: (await toggleTasks($)) ? s.opened : s.closed }
  })

  on('ui.render', { component: 'Pane', requestId: TASKS_PANE }, async ($, e) => {
    const s = tr().tasks
    // Read while drawing, so a new publish of marvin's registry (tiers) draws the view again.
    await refreshRegistry($)
    const isMarvin = (await read($, session)).isMarvin === true
    const m = tasksModel(await read($, flow), await read($, agents), isMarvin)
    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    if (!m) {
      if (!isMarvin) return <Text dimColor>{s.none}</Text>
      // A Marvin session with nothing reported yet: the idle card, as the band's idle row.
      const conductor = resolveAvatar('', 'orchestrator', currentRegistry())
      const word = `${tr().marvin} · ${s.idle}`
      if (e.surface === 'desktop' && 'Svg' in ui) {
        const { Svg } = ui
        const W = Math.max(260, Math.min(900, (e.props.bodyColumns || 60) * 8 - 8))
        return <Svg key="tasks-idle" source={idleCardSvg(W, conductor, word, s.idleHint)} alt={`${word}. ${s.idleHint}`} width={W} height={IDLE_H} />
      }
      return (
        <Box flexDirection="column">
          <Text>
            <Text color={conductor.color}>{glyphOf(conductor.costume)}</Text>
            <Text bold>{` ${word}`}</Text>
          </Text>
          <Text dimColor wrap="truncate-end">
            {s.idleHint}
          </Text>
        </Box>
      )
    }
    const align = isRtl() ? 'flex-end' : undefined

    if (e.surface === 'desktop' && 'Svg' in ui) {
      const { Svg } = ui
      const W = Math.max(260, Math.min(900, (e.props.bodyColumns || 60) * 8 - 8))
      const alt = `${m.title ? `${m.title}: ` : ''}${m.isFinished ? s.finished : m.label}, ${m.counts.done} ${s.done}, ${m.counts.running} ${s.running}, ${m.counts.waiting} ${s.waiting}`
      const header = <Svg key="tasks-header" source={tasksHeaderSvg(W, m)} alt={alt} width={W} height={headerHeightOf(m)} />
      // Minimized to a widget (the desktop app's small form; clicks may not reach it): the header alone.
      if ((e.props.placement as string) === 'widget') return header
      const row = (r: TaskRow) => (
        <Svg
          key={`task-${r.key}`}
          source={taskRowSvg(W, r)}
          alt={[r.key, r.title, r.size, personaOf(r), statusWord(r), rowMeta(r), stepLabel(r)].filter(Boolean).join(', ')}
          width={W}
          height={rowHeight(r)}
        />
      )
      return (
        <Box flexDirection="column" alignItems={align}>
          {header}
          {m.rows.length === 0 ? <Text dimColor>{s.empty}</Text> : m.rows.map(row)}
          {m.extra.length > 0 ? <Text dimColor>{`${s.unplanned} · ${m.extra.length}`}</Text> : null}
          {m.extra.map(row)}
        </Box>
      )
    }

    const cols = Math.max(24, e.props.bodyColumns || 60)
    const barW = Math.max(8, Math.min(24, cols - 30))
    const total = Math.max(m.total, 1)
    const count = m.isFinished ? s.finished : m.label
    return (
      <Box flexDirection="column">
        {m.title ? (
          <Text bold wrap="truncate-end">
            {m.title}
          </Text>
        ) : null}
        <Text wrap="truncate-end">
          <Text color={m.isFinished ? 'green' : ACCENT}>{ctxBar(m.isFinished ? 100 : (100 * m.done) / total, barW)}</Text>
          {count ? <Text bold>{` ${count}`}</Text> : null}
          <Text dimColor>{'  '}</Text>
          <Text color="green">{`✓ ${m.counts.done}`}</Text>
          <Text dimColor>{` ${s.done}  `}</Text>
          <Text color={ACCENT}>{`● ${m.counts.running}`}</Text>
          <Text dimColor>{` ${s.running}  ○ ${m.counts.waiting} ${s.waiting}`}</Text>
        </Text>
        <Box flexDirection="column" marginTop={1}>
          {m.rows.length === 0 ? <Text dimColor>{s.empty}</Text> : m.rows.map(r => textRow(ui, r, cols))}
          {m.extra.length > 0 ? <Text dimColor>{`${s.unplanned} · ${m.extra.length}`}</Text> : null}
          {m.extra.map(r => textRow(ui, r, cols))}
        </Box>
      </Box>
    )
  })
}

const IDLE_H = 60

/** The Details view's idle card: the resting conductor, `Marvin · idle` and a one-line hint. */
export function idleCardSvg(W: number, avatar: ReturnType<typeof resolveAvatar>, word: string, hint: string): string {
  const x = crabWidth(CRAB_SCALE) + 14
  return crabSvg(
    W,
    IDLE_H,
    `<g data-idle="1">${crab(mx(W, 0, crabWidth(CRAB_SCALE)), 10, avatar, false, false, CRAB_SCALE, isRtl())}
<text class="t" ${startText(W, x, 26)} font-family="${FONT}" font-size="14" font-weight="600">${xml(word)}</text>
<text class="s" ${startText(W, x, 45)} font-family="${FONT}" font-size="12">${xml(fitText(hint, 12, W - x))}</text></g>`,
  )
}

/** Cells the band's Details button takes, its frame included. */
export const detailsCells = (): number => cells(tr().tasks.details) + 2
