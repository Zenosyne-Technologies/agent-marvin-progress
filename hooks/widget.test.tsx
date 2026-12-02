import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { FLEET_DEFAULT } from './state'
import { WIDGET, widgetOpening } from './widget'

// 0.3.1: the Marvin widget, a glance the desktop app seats in its session rail. It opens by
// itself once per session in a Marvin session drawn only on the desktop; never on a terminal,
// never outside Marvin. It shows idle or the live epic, the running agents, and buttons to the
// agents pane and (in a fleet master) the fleet view.

const PLUGIN = 'marvin-progress'
const PROGRESS = 'mcp__marvin-progress__progress'
const STEP = 'mcp__marvin-progress__step'
const S = '20261202T100000Z-0b6f2d1e-aaaa-bbbb-cccc-0123456789ab'
const SEAT = (placement: 'widget' | 'dock' = 'widget') =>
  ({ component: 'Pane', requestId: WIDGET, props: { title: 'Marvin', isFocused: false, bodyColumns: 36, placement, scroll: { offset: 0, bodyRows: 20 }, view: {} } }) as const
const SURFACES = ['desktop', 'terminal', 'mobile'] as const

type Opened = { id: string; title?: string; placement?: string }
type World = { opened: Opened[]; isMaster: boolean; surfaces: string[] }

function world(on: On, opts: { isMarvin?: boolean; surfaces?: string[] } = {}): World {
  const w: World = { opened: [], isMaster: false, surfaces: opts.surfaces ?? ['desktop'] }
  mock.clock(on, { now: Date.parse('2026-12-02T10:00:00Z') })
  mock.store(on)
  mock.env(on, { HOME: '/nowhere', LANG: 'en_US.UTF-8' })
  on('process.run', () => ({ value: { exitCode: 14, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.repo', () => ({ value: { root: '/repo', remote: null, internal: false } }) as never)
  on('fs.read', ((_$: unknown, e: { path: string }) => {
    if (opts.isMarvin !== false && e.path === '/repo/.marvin/agents/briefing.md') return { value: 'Path: `.marvin/runs/<session>/<KEY|adhoc>/<UTC timestamp>-<persona>.md`' }
    throw new Error(`no file ${e.path}`)
  }) as never)
  on('session.surfaces', (() => ({ value: w.surfaces })) as never)
  on('session.attach', ((_$: unknown, e: { clientId: string }) => ({ clientId: e.clientId })) as never)
  on('turn.complete', ((_$: unknown, e: { answer: string }) => ({ text: e.answer })) as never)
  on('ui.open', ((_$: unknown, e: Opened) => {
    w.opened.push(e)
    return { value: { isPlaced: true } }
  }) as never)
  on('ui.panes', (() => ({ value: [] })) as never)
  on('ui.render', () => ({ type: 'engine', ref: 0 }) as never)
  on('settings.read', async () => ({ value: {} }) as never)
  on('session.start', async () => ({ cwd: '/repo' }) as never)
  on('tool.register', () => ({ value: undefined }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('session.cwd', () => ({ value: '/repo' }) as never)
  on('agent.spawn', (() => ({ model: 'claude-sonnet-5-5', agentId: 'a1' })) as never)
  // The fleet view's own state, seeded as a master's when a test says so.
  on('state.get', ((_$: unknown, e: { plugin: string; key: string }, next: (e: unknown) => unknown) =>
    w.isMaster && e.plugin === PLUGIN && e.key === 'fleet' ? { value: { value: { ...FLEET_DEFAULT, isMaster: true }, version: 99 } } : next(e)) as never)
  return w
}

const start = ($: Engine) => $.session.start({ source: 'startup', cwd: '/repo', surface: 'desktop', isInteractive: true } as never)

type El = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
const flat = (node: unknown): string => {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  const el = node as El
  const own = el.type === 'Button' ? String(el.props?.label ?? '') : el.type === 'Svg' ? `${String(el.props?.alt ?? '')} ${String(el.props?.source ?? '')}` : ''
  return own + (el.children ?? []).map(flat).join(el.type === 'Box' ? ' ' : '')
}
const buttons = (node: unknown): string[] => {
  if (!node || typeof node !== 'object') return []
  const el = node as El
  return [...(el.type === 'Button' ? [String(el.props?.key)] : []), ...(el.children ?? []).flatMap(buttons)]
}
const drawn = async ($: Engine, surface: (typeof SURFACES)[number], placement: 'widget' | 'dock' = 'widget') => {
  const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...SEAT(placement) } as never)
  const tree = await ui.drawn()
  await ui.unmount()
  return tree
}
const widgetOpens = (w: World) => w.opened.filter(o => o.id === WIDGET)

test('widget: asks for the widget seat', () => {
  expect(widgetOpening()).toEqual({ id: WIDGET, title: 'Marvin', placement: 'widget' })
})

test('widget: opens in a Marvin session on the desktop, once', async ($, on) => {
  const w = world(on)
  await start($)
  expect(widgetOpens(w)).toHaveLength(1)
  expect(widgetOpens(w)[0]?.title).toBe('Marvin')
  // Another desktop client attaching does not open it again: closing it stays the person's call.
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:2' } as never)
  expect(widgetOpens(w)).toHaveLength(1)
})

test('widget: not outside a Marvin session', async ($, on) => {
  const w = world(on, { isMarvin: false })
  await start($)
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:2' } as never)
  expect(widgetOpens(w)).toEqual([])
})

test('widget: never on a terminal', async ($, on) => {
  const w = world(on, { surfaces: ['terminal', 'desktop'] })
  await start($)
  expect(widgetOpens(w)).toEqual([])
})

test('widget: opens when the desktop app attaches later', async ($, on) => {
  const w = world(on, { surfaces: [] })
  await start($)
  expect(widgetOpens(w)).toEqual([])
  w.surfaces = ['desktop']
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' } as never)
  expect(widgetOpens(w)).toHaveLength(1)
})

test('widget: idle, then live', async ($, on) => {
  world(on)
  await start($)
  for (const surface of SURFACES) {
    const out = flat(await drawn($, surface))
    expect(out).toContain('Marvin is active')
    expect(out).toMatch(/idle/)
  }
  await $.tool.call({
    tool: PROGRESS,
    milestone: 'M4',
    epic: 'Widget',
    tasks: [
      { key: 'AOS-1', title: 'One', after: [] },
      { key: 'AOS-2', title: 'Two', after: [] },
    ],
    closed: ['AOS-1'],
  } as never)
  await $.agent.spawn({ tool_use_id: 't1', prompt: `Run report: ./.marvin/runs/${S}/AOS-2/20261202T100000Z-developer-small.md`, description: 'Build', subagentType: 'marvin:developer-small', provider: 'engine', parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  await $.tool.call({ tool: STEP, agentId: 'a1', done: 1, total: 3, note: 'x' } as never)
  for (const surface of SURFACES) {
    for (const placement of ['widget', 'dock'] as const) {
      const out = flat(await drawn($, surface, placement))
      expect(out).toContain('Marvin is active')
      expect(out).toContain('M4 · Widget')
      expect(out).toContain('1/2')
      // The running agent's row: its persona, key and steps.
      expect(out).toContain('developer-small')
      expect(out).toContain('AOS-2')
      expect(out).toContain('1/3')
      expect(out).not.toMatch(/\bidle\b/)
    }
  }
  // The epic finished: idle again, naming it.
  await $.tool.call({ tool: PROGRESS, closed: ['AOS-2'], finished: true } as never)
  await $.turn.complete({ agentId: 'a1', reason: 'answer', answer: 'done', usage: null } as never)
  for (const surface of SURFACES) expect(flat(await drawn($, surface))).toContain('last: Widget ✓ 2/2')
})

test('widget: buttons open the agents pane and the fleet view', async ($, on) => {
  const w = world(on)
  await start($)
  for (const surface of SURFACES) {
    // Not a fleet master: the agents button alone.
    expect(buttons(await drawn($, surface))).toEqual(['marvin-widget-agents'])
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...SEAT() } as never)
    await ui.press({ key: 'marvin-widget-agents' })
    expect(w.opened.at(-1)?.id).toBe('marvin-agents')
    await ui.unmount()
  }
  w.isMaster = true
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...SEAT() } as never)
    expect(buttons(await ui.drawn())).toEqual(['marvin-widget-agents', 'marvin-widget-fleet'])
    await ui.press({ key: 'marvin-widget-fleet' })
    expect(w.opened.at(-1)?.id).toBe('marvin-fleet')
    await ui.unmount()
  }
})
