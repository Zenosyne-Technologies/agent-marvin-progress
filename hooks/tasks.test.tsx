import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { AgentRun, Flow } from '../types'
import { runKey, runTitle } from './flow'
import { tasksModel } from './tasks'

// 0.3.0: the band has no close and shows whenever the session has progress (always, in a
// Marvin session). 0.3.1: Show at the row's right end grows the band in place with the tasks
// behind its `x/y` under the row, the usage band's way; Hide folds it. No pane any more.

const PLUGIN = 'marvin-progress'
const PROGRESS = 'mcp__marvin-progress__progress'
const STEP = 'mcp__marvin-progress__step'
const START = Date.parse('2026-12-02T10:00:00Z')
const S = '20261202T100000Z-0b6f2d1e-aaaa-bbbb-cccc-0123456789ab'
const brief = (key: string, persona: string) => `Do the work.\nRun report: ./.marvin/runs/${S}/${key}/20261202T100000Z-${persona}.md`
const BAND = { component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 4, bodyColumns: 140, scroll: { offset: 0, bodyRows: 4 }, view: {} } } as const
const OLD_PANE = { component: 'Pane', requestId: 'marvin-tasks', props: { title: 'Tasks', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const
const TALL = { ...BAND, props: { ...BAND.props, maxRows: 14, scroll: { offset: 0, bodyRows: 14 } } } as const
const SURFACES = ['terminal', 'desktop', 'mobile'] as const

type Opened = { id: string; focus?: boolean; closeOnEscape?: boolean }

function world(on: On, opts: { isMarvin?: boolean } = {}): { opened: Opened[]; closed: string[] } {
  const opened: Opened[] = []
  const closed: string[] = []
  const open = new Set<string>()
  mock.clock(on, { now: START })
  mock.store(on)
  mock.env(on, { HOME: '/nowhere', LANG: 'en_US.UTF-8' })
  on('process.run', () => ({ value: { exitCode: 14, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.repo', () => ({ value: { root: '/repo', remote: null, internal: false } }) as never)
  on('fs.read', ((_$: unknown, e: { path: string }) => {
    if (opts.isMarvin !== false && e.path === '/repo/.marvin/agents/briefing.md') return { value: 'Path: `.marvin/runs/<session>/<KEY|adhoc>/<UTC timestamp>-<persona>.md`' }
    throw new Error(`no file ${e.path}`)
  }) as never)
  on('ui.open', ((_$: unknown, e: Opened) => {
    opened.push(e)
    open.add(e.id)
    return { value: { isPlaced: true } }
  }) as never)
  on('ui.close', ((_$: unknown, e: { id: string }) => {
    closed.push(e.id)
    open.delete(e.id)
    return { value: undefined }
  }) as never)
  on('ui.panes', (() => ({ value: [...open].map(id => ({ id, title: id, isPlaced: true })) })) as never)
  on('ui.render', () => ({ type: 'engine', ref: 0 }) as never)
  let n = 0
  on('agent.spawn', (() => ({ model: 'claude-sonnet-5-5', agentId: `a${++n}` })) as never)
  on('turn.complete', ((_$: unknown, e: { answer: string }) => ({ text: e.answer })) as never)
  return { opened, closed }
}

const plan = ($: Engine, extra: Record<string, unknown> = {}) =>
  $.tool.call({
    tool: PROGRESS,
    milestone: 'M4',
    epic: 'Details view',
    tasks: [
      { key: 'AOS-1', title: 'Drop the close', size: 'xs', persona: 'marvin:developer-micro', after: [] },
      { key: 'AOS-2', title: 'Always show the band', size: 's', persona: 'marvin:developer-small', after: [] },
      { key: 'AOS-3', title: 'Details pane', size: 'm', persona: 'marvin:developer-small', after: ['AOS-1'] },
      { key: 'AOS-4', title: 'Release', size: 'xs', persona: 'marvin:ponytail', after: ['AOS-3'] },
    ],
    closed: ['AOS-1'],
    ...extra,
  } as never)

// AOS-2 has a finished build (between gates, no run live); AOS-3's build runs, 2 of 5 steps in.
async function work($: Engine): Promise<void> {
  const spawn = (id: string, key: string) =>
    $.agent.spawn({ tool_use_id: id, prompt: brief(key, 'developer-small'), description: `Build ${key}`, subagentType: 'marvin:developer-small', provider: 'engine', parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  await spawn('t1', 'AOS-2')
  await $.turn.complete({ agentId: 'a1', reason: 'answer', answer: 'built', usage: null } as never)
  await spawn('t2', 'AOS-3')
  await $.tool.call({ tool: STEP, agentId: 'a2', done: 2, total: 5, note: 'wiring the pane' } as never)
}

// What a session start needs beneath the plugins; registered before the test's first call on `$`.
function startable(on: On): void {
  on('settings.read', async () => ({ value: {} }) as never)
  on('session.start', async () => ({ cwd: '/repo' }) as never)
  on('tool.register', () => ({ value: undefined }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('session.cwd', () => ({ value: '/repo' }) as never)
}
const start = ($: Engine) => $.session.start({ source: 'startup', cwd: '/repo', surface: 'terminal', isInteractive: true } as never)

type El = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
const flat = (node: unknown): string => {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  const el = node as El
  const own = el.type === 'Button' ? String(el.props?.label ?? '') : el.type === 'Svg' ? `${String(el.props?.alt ?? '')} ${String(el.props?.source ?? '')}` : ''
  return own + (el.children ?? []).map(flat).join(el.type === 'Box' ? ' ' : '')
}
const buttons = (node: unknown): El[] => {
  if (!node || typeof node !== 'object') return []
  const el = node as El
  return [...(el.type === 'Button' ? [el] : []), ...(el.children ?? []).flatMap(buttons)]
}
const keyed = (node: unknown, key: string): El | undefined => {
  if (!node || typeof node !== 'object') return undefined
  const el = node as El
  if (el.props?.key === key) return el
  for (const k of el.children ?? []) {
    const hit = keyed(k, key)
    if (hit) return hit
  }
  return undefined
}
const isEngine = (node: unknown): boolean => !!node && typeof node === 'object' && (node as El).type === 'engine'

const drawn = async ($: Engine, surface: (typeof SURFACES)[number], at: object): Promise<unknown> => {
  const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...at } as never)
  const tree = await ui.drawn()
  await ui.unmount()
  return tree
}

// The band with its body shown: Show pressed, drawn, Hide pressed again (the toggle is per session).
const expanded = async ($: Engine, surface: (typeof SURFACES)[number], at: object = BAND): Promise<unknown> => {
  const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...at } as never)
  await ui.press({ key: 'marvin-show' })
  const tree = await ui.drawn()
  await ui.press({ key: 'marvin-show' })
  await ui.unmount()
  return tree
}

test('band: no close control', async ($, on) => {
  world(on)
  await plan($)
  await work($)
  for (const surface of SURFACES) {
    const tree = await drawn($, surface, BAND)
    const all = buttons(tree)
    expect(all.length).toBeGreaterThan(0)
    expect(all.filter(b => b.props?.role === 'dismiss')).toEqual([])
    expect(all.map(b => String(b.props?.label ?? ''))).not.toContain('✕')
    expect(all.map(b => String(b.props?.key ?? ''))).not.toContain('marvin-dismiss')
  }
})

test('band: shows while progress exists', async ($, on) => {
  world(on)
  // No progress: the band is left to what sits beneath.
  for (const surface of SURFACES) expect(isEngine(await drawn($, surface, BAND)) || flat(await drawn($, surface, BAND)) === '').toBe(true)
  await plan($)
  for (const surface of SURFACES) expect(flat(await drawn($, surface, BAND))).toContain('1/4')
  // A finished epic keeps the end-of-epic row (`Done`) until a new flow starts.
  await $.tool.call({ tool: PROGRESS, closed: ['AOS-2', 'AOS-3', 'AOS-4'], finished: true } as never)
  for (const surface of SURFACES) expect(flat(await drawn($, surface, BAND))).toContain('Done')
})

test('band: an old dismissal is ignored', async ($, on) => {
  world(on)
  // A session that stored the 0.2.x dismissal (its ✕ pressed) still shows its band: nothing reads it any more.
  // Seeded once the report is in (its auto-open writes the panel), as an older session left it.
  let isSeeded = false
  const dismissed = { isCompact: false, isDoneCollapsed: false, autoOpenedFor: 'flow:M4/Details view', isBandDismissed: true }
  on('state.get', ((_$: unknown, e: { plugin: string; key: string }, next: (e: unknown) => unknown) =>
    isSeeded && e.plugin === PLUGIN && e.key === 'panel' ? { value: { value: dismissed, version: 99 } } : next(e)) as never)
  await plan($)
  isSeeded = true
  for (const surface of SURFACES) expect(flat(await drawn($, surface, BAND))).toContain('1/4')
})

test('band: only live and planned work beside the crab', async ($, on) => {
  world(on)
  await plan($)
  await work($)
  const crew = async (surface: (typeof SURFACES)[number]) => {
    const tree = await drawn($, surface, BAND)
    return { label: buttons(tree).find(b => b.props?.key === 'marvin-agents')?.props?.label, out: flat(tree) }
  }
  // AOS-3's build runs; AOS-2 sits between gates; AOS-4 waits; AOS-1 is closed and a1 finished.
  for (const surface of SURFACES) expect((await crew(surface)).label).toBe('×3')
  // AOS-2 closes: it drops off, and its finished run with it.
  await $.tool.call({ tool: PROGRESS, closed: ['AOS-2'] } as never)
  for (const surface of SURFACES) expect((await crew(surface)).label).toBe('×2')
  // AOS-3 closes while its agent still runs: the agent drops off the band, crab and label too.
  await $.tool.call({ tool: PROGRESS, closed: ['AOS-3'] } as never)
  for (const surface of SURFACES) {
    const { label, out } = await crew(surface)
    expect(label).toBe('×1')
    expect(out).not.toContain('AOS-3')
    expect(out).toContain('3/4')
    // With nothing live the crab is the orchestrator's conductor, not the closed task's builder.
    if (surface !== 'terminal') expect(out).toMatch(/data-avatar="conductor\//)
  }
  // The band's body still shows the closed tasks, as a faded strip of ticked keys.
  const body = flat(await expanded($, 'desktop'))
  expect(body).toMatch(/<g data-state="done" opacity="0\.5">[^]*AOS-1[^]*AOS-2[^]*AOS-3/)
  // What waits is listed in full strength.
  expect(body).toMatch(/<g data-state="waiting">[^]*AOS-4/)
})

test('band: shows for worker steps alone', async ($, on) => {
  world(on)
  // No `progress` call at all: a Marvin worker reporting steps on its task is progress too.
  await work($)
  for (const surface of SURFACES) {
    const tree = await drawn($, surface, BAND)
    expect(flat(tree)).toContain('AOS-3')
    expect(buttons(tree).some(b => b.props?.key === 'marvin-show')).toBe(true)
  }
})

test('details: model', () => {
  const run = (id: string, key: string, status: AgentRun['status'], extra: Partial<AgentRun> = {}): AgentRun => ({
    id, agentId: id, type: 'marvin:developer-small', description: '', model: 'claude-sonnet-5-5', status, startedAt: 0, contextTokens: 0, contextMax: 1, tokens: 0, costUsd: 0, steps: 0, round: 1,
    link: { key, persona: 'developer-small' }, gate: 'build', ...extra,
  })
  const f: Flow = {
    milestone: 'M', epic: 'E', done: 2, isFinished: false, closed: ['A-1', 'X-9'],
    tasks: [
      { key: 'A-1', title: 'one', after: [] },
      { key: 'A-2', title: 'two', size: 's', after: [] },
      { key: 'A-3', title: 'three', after: ['A-2'] },
    ],
  }
  const list = [run('r1', 'A-2', 'running', { stepDone: 9, stepTotal: 4, stepNote: 'n' }), run('r2', 'Z-5', 'running')]
  const m = tasksModel(f, list, true)
  // `x/y` is the band's own: closed over the plan (a key closed outside it counts, as the band counts it).
  expect(m?.label).toBe('2/3')
  expect(m?.rows.map(r => [r.key, r.status])).toEqual([['A-1', 'done'], ['A-2', 'running'], ['A-3', 'waiting'], ['X-9', 'done']])
  // Running counts the live runs (the agents pane's Running), waiting the open tasks no run is on.
  expect(m?.counts).toEqual({ done: 2, running: 2, waiting: 1 })
  // A step count past the total is clamped; a live run on a key outside the plan is a Running row of its own.
  expect(m?.rows[1]?.step).toEqual({ done: 4, total: 4, note: 'n' })
  expect(m?.live.map(r => r.key)).toEqual(['A-2', 'Z-5'])
  expect(m?.extra).toEqual([])
  // No flow and no Marvin task: nothing to show.
  expect(tasksModel(null, [], true)).toBeNull()
  expect(tasksModel(null, list, false)).toBeNull()
})

test('idle: shown with marvin and no progress', async ($, on) => {
  world(on)
  startable(on)
  await start($)
  for (const surface of SURFACES) {
    const tree = await drawn($, surface, BAND)
    const out = flat(tree)
    expect(out).toContain('Marvin · idle')
    // One quiet row: Details, no crew count, no bar, no last epic yet.
    expect(buttons(tree).map(b => b.props?.key)).toEqual(['marvin-show'])
    expect(out).not.toMatch(/\d+\/\d+/)
    expect(out).not.toContain('last:')
    if (surface !== 'terminal') {
      expect(out).toContain('data-idle="1"')
      // The resting conductor: drawn still (no `moving` in its tag).
      expect(out).toMatch(/data-avatar="conductor\/#[0-9A-Fa-f]{6}\/[a-z]+"/)
    }
  }
  // Show grows it to the idle card.
  for (const surface of SURFACES) {
    const tree = await expanded($, surface)
    expect(keyed(tree, 'marvin-body')).toBeDefined()
    expect(flat(tree)).toContain('Nothing in progress. The next plan shows here.')
  }
})

test('idle: hidden without marvin', async ($, on) => {
  world(on, { isMarvin: false })
  startable(on)
  await start($)
  for (const surface of SURFACES) {
    const tree = await drawn($, surface, BAND)
    expect(isEngine(tree) || flat(tree) === '').toBe(true)
  }
})

test('idle: live on the first report, idle again when the epic finishes', async ($, on) => {
  world(on)
  startable(on)
  await start($)
  for (const surface of SURFACES) expect(flat(await drawn($, surface, BAND))).toContain('Marvin · idle')
  await plan($)
  for (const surface of SURFACES) {
    const tree = await drawn($, surface, BAND)
    const out = flat(tree)
    expect(out).toContain('1/4')
    expect(out).not.toContain('Marvin · idle')
    expect(buttons(tree).map(b => b.props?.key)).toContain('marvin-agents')
  }
  await $.tool.call({ tool: PROGRESS, closed: ['AOS-2', 'AOS-3', 'AOS-4'], finished: true } as never)
  for (const surface of SURFACES) {
    const out = flat(await drawn($, surface, BAND))
    expect(out).toContain('Marvin · idle')
    expect(out).toContain('last: Details view ✓ 4/4')
    // Show grows it to the last epic's summary: every task ticked, the epic done.
    const body = flat(await expanded($, surface))
    expect(body).toMatch(/LAST EPIC/)
    expect(body).toMatch(/DONE · 4/)
    for (const key of ['AOS-1', 'AOS-2', 'AOS-3', 'AOS-4']) expect(body).toContain(key)
  }
  // A new epic brings the live row back.
  await $.tool.call({ tool: PROGRESS, epic: 'Next epic', tasks: [{ key: 'AOS-9', title: 'Next', after: [] }] } as never)
  for (const surface of SURFACES) expect(flat(await drawn($, surface, BAND))).toContain('0/1')
})

test('show: grows the band in place, hide folds it', async ($, on) => {
  const w = world(on)
  await plan($)
  await work($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...BAND } as never)
    // Folded: one row, Show at its right end, no body.
    let tree = await ui.drawn()
    expect(keyed(tree, 'marvin-show')?.props?.label).toBe('Show')
    expect(keyed(tree, 'marvin-body')).toBeUndefined()
    const row = buttons(tree).map(b => b.props?.key)
    expect(row.at(-1)).toBe('marvin-show')
    // Show: the same band, a column of the row and the body under it; the button reads Hide.
    await ui.press({ key: 'marvin-show' })
    tree = await ui.drawn()
    expect(keyed(tree, 'marvin-show')?.props?.label).toBe('Hide')
    const body = keyed(tree, 'marvin-body')
    expect(body).toBeDefined()
    const top = tree as El
    expect(top.props?.flexDirection).toBe('column')
    expect(keyed(top.children?.[0], 'marvin-row') ?? (top.children?.[0] as El)?.props?.key).toBeTruthy()
    // Hide folds it back to the one row.
    await ui.press({ key: 'marvin-show' })
    tree = await ui.drawn()
    expect(keyed(tree, 'marvin-body')).toBeUndefined()
    expect(keyed(tree, 'marvin-show')?.props?.label).toBe('Show')
    await ui.unmount()
  }
  // Never a pane: nothing was opened.
  expect(w.opened.map(o => o.id)).not.toContain('marvin-tasks')
})

test('show: remembered per session in state', async ($, on) => {
  world(on)
  await plan($)
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND } as never)
  await ui.press({ key: 'marvin-show' })
  await ui.unmount()
  // A fresh mount (a redraw, another surface) finds the band still shown.
  for (const surface of SURFACES) expect(keyed(await drawn($, surface, BAND), 'marvin-body')).toBeDefined()
})

test('show: the body lists the tasks with their states', async ($, on) => {
  world(on)
  await plan($)
  await work($)
  for (const surface of SURFACES) {
    const out = flat(await expanded($, surface, TALL))
    // Small-caps groups: running, up next, done.
    // Running lists the live runs (AOS-3's build); AOS-2, between gates, waits up next, marked in progress.
    expect(out).toMatch(/RUNNING · 1/)
    expect(out).toMatch(/UP NEXT · 2/)
    expect(out).toMatch(/DONE · 1/)
    for (const key of ['AOS-1', 'AOS-2', 'AOS-3', 'AOS-4']) expect(out).toContain(key)
    // The live run's dotted step bar and note; a task between gates shows its gate.
    expect(out).toContain('2/5 · wiring the pane')
    expect(out).toContain('developer-small · small')
    // Desktop and mobile draw the band (row and body); the terminal writes it.
    if (surface !== 'terminal') {
      expect(out).toContain('data-state="running live"')
      expect(out).toContain('data-state="running"')
      expect(out).toContain('<g data-state="waiting">')
      expect(out).toMatch(/<g data-state="done" opacity="0\.5">[^]*AOS-1/)
      // The epic's own count, a dot per task.
      expect(out).toMatch(/PROGRESS/)
      expect(out).toContain('>1/4<')
    } else {
      expect(out).toMatch(/● AOS-3/)
      expect(out).toMatch(/◐ AOS-2/)
      expect(out).toMatch(/○ AOS-4/)
      expect(out).toMatch(/✓ AOS-1/)
      expect(out).toContain('●●·')
    }
  }
  // A short band keeps the live run's tile.
  const short = flat(await expanded($, 'terminal'))
  expect(short).toMatch(/● AOS-3/)
})

test('show: many tasks stay compact', async ($, on) => {
  world(on)
  const tasks = Array.from({ length: 40 }, (_, i) => ({ key: `K-${i}`, title: `Task ${i}`, after: [] }))
  await $.tool.call({ tool: PROGRESS, epic: 'Big', tasks, closed: tasks.slice(0, 25).map(t => t.key) } as never)
  for (const surface of SURFACES) {
    const tree = await expanded($, surface)
    const out = flat(tree)
    // Waiting overflow is summarised, the done strip folds the rest into a count.
    expect(out).toMatch(/\+12 more/)
    expect(out).toMatch(/DONE · 25/)
    if (surface !== 'terminal') {
      const svg = (keyed(tree, 'marvin-body')?.children ?? []).find(c => (c as El).type === 'Svg') as El | undefined
      expect(Number(svg?.props?.height)).toBeGreaterThan(40)
      expect(Number(svg?.props?.height)).toBeLessThanOrEqual(170)
    }
  }
})

test('show: the old Details pane is gone', async ($, on) => {
  const w = world(on)
  await plan($)
  for (const surface of SURFACES) {
    const tree = await drawn($, surface, BAND)
    expect(keyed(tree, 'marvin-details')).toBeUndefined()
    expect(buttons(tree).map(b => String(b.props?.label ?? ''))).not.toContain('Details')
    // No hook draws a tasks pane any more: the engine's own node is all it gets.
    expect(isEngine(await drawn($, surface, OLD_PANE))).toBe(true)
  }
  expect(w.opened.map(o => o.id)).not.toContain('marvin-tasks')
})

test('show: the command toggles the body', async ($, on) => {
  const w = world(on)
  startable(on)
  await start($)
  await plan($)
  expect((await $.command.run({ command: 'marvin-tasks', args: '' } as never))?.text).toBe('Band details shown.')
  expect(keyed(await drawn($, 'terminal', BAND), 'marvin-body')).toBeDefined()
  expect((await $.command.run({ command: 'marvin-tasks', args: '' } as never))?.text).toBe('Band details hidden.')
  expect(keyed(await drawn($, 'terminal', BAND), 'marvin-body')).toBeUndefined()
  expect((await $.command.run({ command: 'marvin-tasks', args: 'open' } as never))?.text).toBe('Band details shown.')
  expect((await $.command.run({ command: 'marvin-tasks', args: 'open' } as never))?.text).toBe('Band details shown.')
  expect(keyed(await drawn($, 'terminal', BAND), 'marvin-body')).toBeDefined()
  expect(w.opened.map(o => o.id)).not.toContain('marvin-tasks')
})

// --- Which task a run works on (v0.3.2 fix): a run whose brief carried no parseable run path still
// counts, through the key heading its description; the details' Running is the agents pane's.

test('match: runKey and runTitle', () => {
  const known = new Set(['AOS-3', 'AOS-351'])
  expect(runKey({ link: { key: 'AOS-9', persona: 'developer' }, description: 'AOS-3 x' }, known)).toBe('AOS-9') // the run path wins
  expect(runKey({ description: 'AOS-351 correction a8 final' }, known)).toBe('AOS-351')
  expect(runKey({ description: '[AOS-3] fix the parser' }, known)).toBe('AOS-3')
  expect(runKey({ description: 'AOS-3: fix' }, known)).toBe('AOS-3')
  expect(runKey({ description: 'AOS-30 something' }, known)).toBeUndefined() // another key, not a prefix match
  expect(runKey({ description: 'AOS-3510 something' }, known)).toBeUndefined()
  expect(runKey({ description: 'Fix AOS-3 later' }, known)).toBeUndefined() // only a key heading it counts
  expect(runKey({ description: 'AOS-7 unknown task' }, known)).toBeUndefined() // a key no plan or close reported
  expect(runKey({ description: '' }, known)).toBeUndefined()
  expect(runTitle({ description: 'AOS-351 correction a8 final' }, 'AOS-351')).toBe('correction a8 final')
  expect(runTitle({ description: 'AOS-3: fix' }, 'AOS-3')).toBe('fix')
  expect(runTitle({ description: 'Tidy fixtures' }, undefined)).toBe('Tidy fixtures')
})

// A run dispatched with a brief that names no run path: unlinked, its key only in its description.
const unlinked = ($: Engine, id: string, description: string, type = 'marvin:developer') =>
  $.agent.spawn({ tool_use_id: id, prompt: 'Do the work. No run path here.', description, subagentType: type, provider: 'engine', parentModel: 'claude-opus-5-5', background: false, fork: false } as never)

const agentsPane = { component: 'Pane', requestId: 'marvin-agents', props: { title: '', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const

test('match: a run whose description opens with the key is that task running', async ($, on) => {
  world(on)
  startable(on)
  await start($)
  await plan($)
  await unlinked($, 't1', 'AOS-3 correction a8 final')
  await $.tool.call({ tool: STEP, agentId: 'a1', done: 2, total: 6, note: 'Hook implemented, re-running suite' } as never)
  for (const surface of SURFACES) {
    const out = flat(await expanded($, surface, TALL))
    expect(out).toMatch(/RUNNING · 1/)
    expect(out).toContain('correction a8 final')
    expect(out).toContain('2/6 · Hook implemented, re-running suite')
    // AOS-3 is running, so up next holds only AOS-2 and AOS-4.
    expect(out).toMatch(/UP NEXT · 2/)
    if (surface !== 'terminal') expect(out).toMatch(/1 running/)
    // The band's crew counts the run once, not the run and its task: the live run plus AOS-2 and AOS-4.
    const band = buttons(await drawn($, surface, BAND)).find(b => b.props?.key === 'marvin-agents')
    expect(band?.props?.label).toBe('×3')
  }
  // The agents pane no longer lists AOS-3 as planned while its agent works.
  const pane = flat(await drawn($, 'terminal', agentsPane))
  expect(pane).toContain('Planned · 2')
  expect(pane).not.toMatch(/AOS-3 · Details pane/)
})

test('match: a run with no key is still running, under its own title', async ($, on) => {
  world(on)
  startable(on)
  await start($)
  await plan($)
  await unlinked($, 't1', 'Tidy the fixtures', 'marvin:developer-micro')
  for (const surface of SURFACES) {
    const out = flat(await expanded($, surface, TALL))
    expect(out).toMatch(/RUNNING · 1/)
    expect(out).toContain('Tidy the fixtures')
    expect(out).toContain('developer-micro')
    expect(out).not.toContain('Nothing running')
    // It works on no planned task: all three open tasks still wait.
    expect(out).toMatch(/UP NEXT · 3/)
  }
})

test('match: two runs on one task are two running rows, one running task', async ($, on) => {
  world(on)
  startable(on)
  await start($)
  await plan($)
  await unlinked($, 't1', 'AOS-3 completion review', 'marvin:validator-completion')
  await unlinked($, 't2', 'AOS-3 security review', 'marvin:validator-security')
  const m = tasksModel(
    { milestone: 'M4', epic: 'Details view', closed: ['AOS-1'], done: 1, isFinished: false, tasks: [{ key: 'AOS-3', title: 'Details pane', after: [] }, { key: 'AOS-4', title: 'Release', after: [] }] },
    [
      { id: 'a1', agentId: 'a1', type: 'marvin:validator-completion', description: 'AOS-3 completion review', model: 'claude-opus-5-5', status: 'running', startedAt: 0, contextTokens: 0, contextMax: 1, tokens: 0, costUsd: 0, steps: 0, round: 1 },
      { id: 'a2', agentId: 'a2', type: 'marvin:validator-security', description: 'AOS-3 security review', model: 'claude-opus-5-5', status: 'running', startedAt: 0, contextTokens: 0, contextMax: 1, tokens: 0, costUsd: 0, steps: 0, round: 1 },
    ],
    true,
  )
  expect(m?.live.map(r => [r.key, r.title])).toEqual([['AOS-3', 'completion review'], ['AOS-3', 'security review']])
  expect(m?.rows.find(r => r.key === 'AOS-3')?.isLive).toBe(true)
  expect(m?.counts).toEqual({ done: 1, running: 2, waiting: 1 })
  for (const surface of SURFACES) {
    const out = flat(await expanded($, surface, TALL))
    expect(out).toMatch(/RUNNING · 2/)
    expect(out).toContain('completion review')
    expect(out).toContain('security review')
    expect(out).toMatch(/UP NEXT · 2/) // AOS-2 and AOS-4; AOS-3 is running
  }
})
