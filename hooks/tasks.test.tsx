import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { AgentRun, Flow } from '../types'
import { tasksModel } from './tasks'

// 0.3.0: the band has no close, shows whenever the session has progress, and its Details
// button opens the tasks behind its `x/y`, each with its state, size, persona and live steps.

const PLUGIN = 'marvin-progress'
const PROGRESS = 'mcp__marvin-progress__progress'
const STEP = 'mcp__marvin-progress__step'
const START = Date.parse('2026-12-02T10:00:00Z')
const S = '20261202T100000Z-0b6f2d1e-aaaa-bbbb-cccc-0123456789ab'
const brief = (key: string, persona: string) => `Do the work.\nRun report: ./.marvin/runs/${S}/${key}/20261202T100000Z-${persona}.md`
const BAND = { component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 4, bodyColumns: 140, scroll: { offset: 0, bodyRows: 4 }, view: {} } } as const
const TASKS = (cols = 70) =>
  ({ component: 'Pane', requestId: 'marvin-tasks', props: { title: 'Tasks', isFocused: false, bodyColumns: cols, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } }) as const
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
const isEngine = (node: unknown): boolean => !!node && typeof node === 'object' && (node as El).type === 'engine'

const drawn = async ($: Engine, surface: (typeof SURFACES)[number], at: object): Promise<unknown> => {
  const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...at } as never)
  const tree = await ui.drawn()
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
  // The Details view still lists the closed tasks, checked and faded.
  const details = flat(await drawn($, 'desktop', TASKS()))
  expect(details).toMatch(/data-state="done">\s*<circle[^<]*\/><path[^<]*\/>\s*<g opacity="0\.5">\s*<text[^>]*>AOS-3</)
  // A row still in play is not faded.
  expect(details).toMatch(/data-state="waiting">\s*<circle[^<]*\/>\s*<g>\s*<text[^>]*>AOS-4</)
})

test('band: shows for worker steps alone', async ($, on) => {
  world(on)
  // No `progress` call at all: a Marvin worker reporting steps on its task is progress too.
  await work($)
  for (const surface of SURFACES) {
    const tree = await drawn($, surface, BAND)
    expect(flat(tree)).toContain('AOS-3')
    expect(buttons(tree).some(b => b.props?.key === 'marvin-details')).toBe(true)
  }
})

test('details: button opens the tasks view', async ($, on) => {
  const w = world(on)
  await plan($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...BAND } as never)
    expect((await ui.find({ key: 'marvin-details' }))?.props.label).toBe('Details')
    await ui.press({ key: 'marvin-details' })
    const last = w.opened.at(-1)
    expect(last?.id).toBe('marvin-tasks')
    // A dialog's manners: it takes the keys and Escape closes it.
    expect(last?.focus).toBe(true)
    expect(last?.closeOnEscape).toBe(true)
    // A second press closes it.
    await ui.press({ key: 'marvin-details' })
    expect(w.closed.at(-1)).toBe('marvin-tasks')
    await ui.unmount()
  }
})

test('details: lists the tasks with their states', async ($, on) => {
  world(on)
  await plan($)
  await work($)
  for (const surface of SURFACES) {
    const out = flat(await drawn($, surface, TASKS()))
    // The band's own count, and the counts by state.
    expect(out).toContain('1/4')
    expect(out).toMatch(/1 done/)
    expect(out).toMatch(/2 running/)
    expect(out).toMatch(/1 waiting/)
    for (const key of ['AOS-1', 'AOS-2', 'AOS-3', 'AOS-4']) expect(out).toContain(key)
    expect(out).toContain('Details pane')
    expect(out).toContain('developer-small · small')
    // The running task's live step bar and note; the waiting one's blocker.
    expect(out).toContain('2/5 · wiring the pane')
    expect(out).toContain('after AOS-3')
    if (surface === 'desktop') {
      expect(out).toMatch(/data-state="done"[^]*AOS-1/)
      expect(out).toContain('data-state="running live"')
      expect(out).toContain('data-state="running"')
      expect(out).toContain('data-state="waiting"')
      expect(out).toContain('>XS<')
    } else {
      expect(out).toMatch(/✓ AOS-1/)
      expect(out).toMatch(/● AOS-3/)
      expect(out).toMatch(/◐ AOS-2/)
      expect(out).toMatch(/○ AOS-4/)
      expect(out).toContain('[m]')
    }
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
  expect(m?.counts).toEqual({ done: 2, running: 1, waiting: 1 })
  // A step count past the total is clamped; a key worked on outside the plan is listed apart.
  expect(m?.rows[1]?.step).toEqual({ done: 4, total: 4, note: 'n' })
  expect(m?.extra.map(r => r.key)).toEqual(['Z-5'])
  // No flow and no Marvin task: nothing to show.
  expect(tasksModel(null, [], true)).toBeNull()
  expect(tasksModel(null, list, false)).toBeNull()
})

test('details: no progress, a quiet line', async ($, on) => {
  world(on, { isMarvin: false })
  for (const surface of SURFACES) expect(flat(await drawn($, surface, TASKS()))).toContain('No progress in this session yet.')
})

test('details: command toggles the view', async ($, on) => {
  const w = world(on)
  startable(on)
  await start($)
  await plan($)
  expect((await $.command.run({ command: 'marvin-tasks', args: '' } as never))?.text).toBe('Tasks view opened.')
  expect(w.opened.at(-1)?.id).toBe('marvin-tasks')
  expect((await $.command.run({ command: 'marvin-tasks', args: '' } as never))?.text).toBe('Tasks view closed.')
  expect((await $.command.run({ command: 'marvin-tasks', args: 'open' } as never))?.text).toBe('Tasks view opened.')
})

// The idle band: a Marvin session always has its row; with nothing in play it rests.
test('idle: shown with marvin and no progress', async ($, on) => {
  world(on)
  startable(on)
  await start($)
  for (const surface of SURFACES) {
    const tree = await drawn($, surface, BAND)
    const out = flat(tree)
    expect(out).toContain('Marvin · idle')
    // One quiet row: Details, no crew count, no bar, no last epic yet.
    expect(buttons(tree).map(b => b.props?.key)).toEqual(['marvin-details'])
    expect(out).not.toMatch(/\d+\/\d+/)
    expect(out).not.toContain('last:')
    if (surface !== 'terminal') {
      expect(out).toContain('data-idle="1"')
      // The resting conductor: drawn still (no `moving` in its tag).
      expect(out).toMatch(/data-avatar="conductor\/#[0-9A-Fa-f]{6}\/[a-z]+"/)
    }
  }
  // Its Details shows the idle card.
  for (const surface of SURFACES) {
    const out = flat(await drawn($, surface, TASKS()))
    expect(out).toContain('Marvin · idle')
    expect(out).toContain('Nothing in progress. The next plan shows here.')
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
  // The Details view, opened by its command, says there is nothing, with no idle card.
  const out = flat(await drawn($, 'desktop', TASKS()))
  expect(out).toContain('No progress in this session yet.')
  expect(out).not.toContain('Marvin · idle')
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
    // Its Details is the last epic's summary: every task checked, the epic done.
    const details = flat(await drawn($, surface, TASKS()))
    expect(details).toContain('Epic done')
    expect(details).toMatch(/4 done/)
  }
  // A new epic brings the live row back.
  await $.tool.call({ tool: PROGRESS, epic: 'Next epic', tasks: [{ key: 'AOS-9', title: 'Next', after: [] }] } as never)
  for (const surface of SURFACES) expect(flat(await drawn($, surface, BAND))).toContain('0/1')
})
