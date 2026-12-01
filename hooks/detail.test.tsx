import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { AgentRun } from '../types'
import { MAX_OPEN, detailHeight, detailRows, fmtClock, hasPointer, isOpenRun } from './detail'
import { LINE_H } from './draw'
import { capRun } from './fleet/writer'
import { FakeFs, NOW, ROOT, child, snap, world as fleetWorld } from './fleet/test-world'
import { PANEL_DEFAULT } from './state'

// Hover names and detail cards (AOS-367): a hover over a crab names its persona and tier
// on the surfaces with a pointer; a press opens the run's card, with only what the mod
// knows about the run. Nothing of the brief is kept but its run-report path.

const PLUGIN = 'marvin-progress'
const STEP = 'mcp__marvin-progress__step'
const PROGRESS = 'mcp__marvin-progress__progress'
const START = Date.parse('2026-11-26T02:00:00Z')
const S = '20261126T000000Z-0b6f2d1e-aaaa-bbbb-cccc-0123456789ab'
const REPORT = `.marvin/runs/${S}/AOS-12/20261126T020000Z-validator-security-a2.md`
const BRIEF = `cd /repo && export SECRET_BRIEF_LINE=1\nReview the diff.\nRun report: ./${REPORT}\nFINAL MESSAGE: VERDICT:`
const PANE = { component: 'Pane', requestId: 'marvin-agents', props: { title: '', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const
const BAND = { component: 'AbovePrompt', props: { hasSurvey: false, isWorking: true, maxRows: 4, bodyColumns: 140, scroll: { offset: 0, bodyRows: 4 }, view: {} } } as const
const FLEET = { ...PANE, requestId: 'marvin-fleet', props: { ...PANE.props, bodyColumns: 90 } } as const
const SURFACES = ['terminal', 'desktop', 'mobile'] as const

function world(on: On): void {
  mock.clock(on, { now: START })
  mock.store(on)
  mock.env(on, { HOME: '/nowhere', LANG: 'en_US.UTF-8' })
  on('process.run', () => ({ value: { exitCode: 14, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.repo', () => ({ value: { root: '/repo', remote: null, internal: false } }) as never)
  on('fs.read', ((_$: unknown, e: { path: string }) => {
    if (e.path === '/repo/.marvin/agents/briefing.md') return { value: 'Path: `.marvin/runs/<session>/<KEY|adhoc>/<UTC timestamp>-<persona>.md`' }
    throw new Error(`no file ${e.path}`)
  }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.render', () => ({ type: 'engine', ref: 0 }) as never)
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'a1' }))
}

// One security validator on AOS-12, two steps of four in, under a reported plan.
async function validator($: Engine): Promise<void> {
  await $.tool.call({ tool: PROGRESS, milestone: 'M1', epic: 'Cards', tasks: [{ key: 'AOS-12', title: 'Harden the parser', after: [] }] } as never)
  await $.agent.spawn({ tool_use_id: 't1', prompt: BRIEF, description: 'Security review', subagentType: 'marvin:validator-security', provider: 'engine', parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  await $.tool.call({ tool: STEP, agentId: 'a1', done: 2, total: 4, note: 'checking inputs' } as never)
}

type El = { type?: string; props?: Record<string, unknown>; hover?: { display?: string }; children?: unknown[] }
const flat = (node: unknown): string => {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  const el = node as El
  const own = el.type === 'Button' ? String(el.props?.label ?? '') : el.type === 'Svg' ? `${String(el.props?.alt ?? '')} ${String(el.props?.source ?? '')}` : ''
  return own + (el.children ?? []).map(flat).join(el.type === 'Box' ? ' ' : '')
}
// Every Box a hover reveals: drawn `display: "none"`, absolutely placed, `hover.display` flex
// (the drawn tree carries `hover` beside `props`).
const reveals = (node: unknown): El[] => {
  if (!node || typeof node !== 'object') return []
  const el = node as El
  const kids = (el.children ?? []).flatMap(reveals)
  const p = el.props ?? {}
  const isReveal = el.type === 'Box' && p.display === 'none' && p.position === 'absolute' && el.hover?.display === 'flex'
  return isReveal ? [el, ...kids] : kids
}
const revealText = (node: unknown): string[] => reveals(node).map(flat)

test('detail: hover names', async ($, on) => {
  world(on)
  await validator($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...PANE } as never)
    const tags = revealText(await ui.drawn())
    if (hasPointer(surface)) expect(tags.some(t => t.includes('marvin:validator-security · heavy'))).toBe(true)
    else expect(tags).toEqual([]) // the terminal has no pointer: no reveals at all
    await ui.unmount()
    const band = await $.ui.mount({ plugin: PLUGIN, surface, ...BAND } as never)
    const bandTags = revealText(await band.drawn())
    if (surface === 'terminal') expect(bandTags).toEqual([])
    else expect(bandTags.some(t => t.includes('marvin:validator-security · heavy'))).toBe(true)
    await band.unmount()
  }
})

test('detail: compact crabs', async ($, on) => {
  world(on)
  await validator($)
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...PANE } as never)
  await ui.press({ key: 'compact' })
  const tree = await ui.drawn()
  // One tile a crab (the run, then the planned task's own), each naming its crab.
  expect(await ui.find({ key: 'crab-a1' })).toBeDefined()
  expect(revealText(tree).some(t => t.includes('marvin:validator-security · heavy'))).toBe(true)
  await ui.unmount()
})

test('detail: press opens', async ($, on) => {
  world(on)
  await validator($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...PANE } as never)
    const closed = flat(await ui.drawn())
    expect(closed).not.toContain(REPORT)
    const button = await ui.find({ key: 'marvin-detail-a1' })
    expect(button).toBeDefined()
    if (surface === 'desktop') {
      // The desktop's Details button shows only under the pointer.
      expect(button?.props.label).toBe('▸ Details')
      expect(revealText(await ui.drawn()).some(t => t.includes('▸ Details'))).toBe(true)
    }
    await ui.press({ key: 'marvin-detail-a1' })
    const open = flat(await ui.drawn())
    for (const want of ['AOS-12 · Harden the parser', 'Security review', 'validate-security · r2', 'marvin:validator-security · heavy', 'Opus 5.5', '2/4 · checking inputs', `started ${fmtClock(START)}`, REPORT]) {
      expect(open).toContain(want)
    }
    if (surface === 'desktop') expect((await ui.find({ key: 'marvin-detail-a1' }))?.props.label).toBe('▾ Hide')
    await ui.press({ key: 'marvin-detail-a1' })
    expect(flat(await ui.drawn())).not.toContain(REPORT)
    await ui.unmount()
  }
})

test('detail: no brief text', async ($, on) => {
  world(on)
  await validator($)
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...PANE } as never)
  await ui.press({ key: 'marvin-detail-a1' })
  expect(JSON.stringify(await ui.drawn())).not.toContain('SECRET_BRIEF_LINE')
  expect(JSON.stringify(await ui.drawn())).not.toContain('Review the diff')
  await ui.unmount()
  // The run keeps the path alone; the fleet status file drops even that.
  const run: AgentRun = { id: 'a1', type: 'marvin:validator-security', description: 'x', model: 'm', status: 'running', startedAt: 0, contextTokens: 0, contextMax: 1, tokens: 0, costUsd: 0, steps: 0, round: 1, reportPath: REPORT }
  expect(capRun(run).reportPath).toBeUndefined()
})

test('detail: rows', async () => {
  const base: AgentRun = { id: 'g1', type: 'general-purpose', description: '', model: 'claude-haiku-5-5', status: 'done', startedAt: START, endedAt: START + 65_000, contextTokens: 0, contextMax: 1, tokens: 1500, costUsd: 0.25, steps: 3, round: 1 }
  const rows = detailRows(base, null, START + 90_000, 'est. (built-in rates)')
  // A run that is no Marvin run: no task or gate, no report; the time is its duration.
  expect(rows.map(r => r.key)).toEqual(['persona', 'model', 'steps', 'time', 'spend'])
  expect(rows.find(r => r.key === 'time')?.value).toBe(`started ${fmtClock(START)} · took 1:05`)
  expect(rows.find(r => r.key === 'spend')?.value).toBe('ctx 0% · 2k tokens · ≈$0.25 est. (built-in rates)')
  expect(rows.find(r => r.key === 'steps')).toMatchObject({ value: 'not reported', bar: 1 })
  // The desktop grid makes room for the step bar: a finished run always draws one.
  expect(detailHeight(rows)).toBe((rows.length + 5) * LINE_H)
  expect(detailHeight(rows.filter(r => r.key !== 'steps'))).toBe((rows.length - 1 + 4) * LINE_H)
  // State written before v0.2.0 has no `openRuns`.
  expect(isOpenRun(PANEL_DEFAULT, 'g1')).toBe(false)
  expect(MAX_OPEN).toBeGreaterThan(1)
})

test('detail: fleet', async ($, on) => {
  const fs = new FakeFs()
  const run: AgentRun = { id: 'c1', agentId: 'c1', type: 'marvin:developer', description: 'Build the parser', model: 'claude-opus-5-5', status: 'running', startedAt: NOW - 60_000, contextTokens: 1000, contextMax: 1_000_000, tokens: 2000, costUsd: 0.5, steps: 2, round: 1, link: { key: 'AOS-11', persona: 'developer' }, gate: 'build' }
  child(fs, 'wt-a', 'AOS-1', snap({ epic: { key: 'AOS-1', title: 'First' }, agents: [run] }))
  const clock = fleetWorld(on, fs, { role: 'master' })
  await $.session.start({ source: 'startup', cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
  await clock.settle()
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...FLEET } as never)
    const crew = revealText(await ui.drawn())
    // No marvin registry here, so the crew's tier is unknown and the chip names the persona alone.
    if (hasPointer(surface)) expect(crew).toContain('marvin:developer')
    else expect(crew).toEqual([])
    await ui.press({ key: 'fleet-expand-AOS-1' })
    await ui.press({ key: 'fleet-detail-c1' })
    const open = flat(await ui.drawn())
    expect(open).toContain('build · r1')
    expect(open).toContain('Build the parser')
    await ui.press({ key: 'fleet-detail-c1' })
    await ui.press({ key: 'fleet-expand-AOS-1' })
    await ui.unmount()
  }
})
