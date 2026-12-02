import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { AgentRun } from '../types'
import { TIER_DEFAULTS } from './avatar'
import { PANE_BG, contrast, inkClass, inkCss, tierInk } from './draw'
import { DONE_H, PLANNED_H, RUN_H, agentSvg, compactSvg, groupHeadSvg, headerSvg, ledgerSvg, runHeight, spendByTier, stageSvg } from './pane-svg'
import { drawerRows } from './pane'
import type { DetailRow } from './detail'

// v0.3.2, the agents pane made bolder: a running run is staged, finished runs fold to quiet ledger
// lines, an issue's gates are drawn, the header splits spend by tier, and tier text reads at AA.

const run = (over: Partial<AgentRun> = {}): AgentRun => ({
  id: 'r1', agentId: 'r1', type: 'marvin:developer-small', description: 'Wire the step bar', model: 'claude-sonnet-5-5', effort: 'high',
  status: 'done', startedAt: 0, endedAt: 69_000, contextTokens: 113_000, contextMax: 1_000_000, tokens: 900_000, costUsd: 0.6, steps: 3, round: 1,
  link: { key: 'AOS-1', persona: 'developer-small' }, gate: 'build', stepDone: 3, stepTotal: 3, stepNote: 'tests green', ...over,
})

test('bolder: tier text reads at 4.5:1 on both pane schemes', () => {
  for (const [tier, a] of Object.entries(TIER_DEFAULTS)) {
    const ink = tierInk(a.color)
    expect([tier, contrast(ink.light, PANE_BG.light) >= 4.5]).toEqual([tier, true])
    expect([tier, contrast(ink.dark, PANE_BG.dark) >= 4.5]).toEqual([tier, true])
  }
  // Named after the colour, so drawings that share a stylesheet never redefine one another's ink.
  expect(inkClass('#D85A30')).toBe('ink-d85a30')
  expect(inkCss(['#D85A30', '#D85A30'])).toBe(inkCss(['#D85A30']))
  expect(inkClass('not a colour')).toBe('ink-888780')
})

test('bolder: a running run is staged, a finished one is a ledger line', () => {
  const live = run({ status: 'running', endedAt: undefined, stepDone: 2, stepTotal: 5, stepNote: 'checking the DoD' })
  expect(runHeight(live)).toBe(RUN_H)
  expect(runHeight(run())).toBe(DONE_H)
  expect(DONE_H).toBeLessThan(RUN_H)
  expect(PLANNED_H).toBeLessThan(RUN_H)
  // The stage: a tinted tile, the dispatch as the headline, one bead a step, two of five filled.
  const stage = stageSvg(632, live, 60_000)
  expect(stage).toContain('fill-opacity="0.10"')
  expect(stage).toContain('font-size="15" font-weight="700">Wire the step bar</text>')
  expect(stage.match(/<circle[^>]*cy="67" r="3.6"/g)).toHaveLength(5)
  expect(stage).toContain('2/5 · checking the DoD')
  expect(stage).toContain('class="live"')
  // The ledger: no bar, the cost and time on the headline's line, ✓ and the last note.
  const ledger = ledgerSvg(632, run(), 69_000)
  expect(ledger).not.toMatch(/height="4" rx="2"/)
  expect(ledger).toContain('≈$0.60 · 1:09')
  expect(ledger).toContain('✓ tests green')
  expect(ledger).not.toContain('class="live"')
  expect(agentSvg(632, run(), 0)).toBe(ledgerSvg(632, run(), 0))
  // What a screen reader hears, never a hover tooltip.
  expect(ledger).toMatch(/<desc>Wire the step bar, developer-small · small, finished, ✓ tests green, ctx 11% · 113k ≈\$0\.60 1:09<\/desc>/)
  expect(ledger).not.toContain('<title>')
})

test('bolder: verdicts are chips, failures are red', () => {
  const pass = ledgerSvg(632, run({ type: 'marvin:validator-security', gate: 'validate-security', verdict: 'PASS', link: { key: 'AOS-1', persona: 'validator-security' } }), 0)
  expect(pass).toContain('data-verdict="PASS"')
  const fail = ledgerSvg(632, run({ type: 'marvin:validator-security', gate: 'validate-security', verdict: 'FAIL', link: { key: 'AOS-1', persona: 'validator-security' } }), 0)
  expect(fail).toMatch(/fill="#D0453F" data-verdict="FAIL"/)
  const errored = ledgerSvg(632, run({ status: 'failed' }), 0)
  expect(errored).toMatch(/fill="#D0453F" font-weight="600"[^>]*>✗ error</)
  // A build run carries no verdict chip.
  expect(ledgerSvg(632, run(), 0)).not.toContain('data-verdict')
})

test('bolder: an issue head draws its gate pipeline', () => {
  const stages = [
    { short: 'build', mark: 'passed' as const },
    { short: 'completion', mark: 'passed' as const },
    { short: 'security', mark: 'running' as const },
    { short: 'document', mark: 'pending' as const },
  ]
  const head = groupHeadSvg(632, 'AOS-12', 'Harden the parser', stages, false, 'AOS-12 · Harden the parser: build ✓ › completion ✓ › security ● › document ○')
  expect(head).toContain('data-stage="build:passed"')
  expect(head).toContain('data-stage="security:running"')
  expect(head).toContain('>security</text>') // the gate in play is named
  expect(head).toContain('<desc>AOS-12 · Harden the parser: build ✓ › completion ✓ › security ● › document ○</desc>')
  // With nothing running, the gate named is the one after the last passed, not an earlier gap.
  const skipped = groupHeadSvg(632, 'AOS-7', '', [
    { short: 'build', mark: 'pending' },
    { short: 'completion', mark: 'passed' },
    { short: 'security', mark: 'passed' },
    { short: 'document', mark: 'pending' },
  ], false)
  expect(skipped).toContain('>document</text>')
  expect(groupHeadSvg(632, 'AOS-7', '', stages, true)).toContain('✓ closed')
})

test('bolder: the header splits spend by tier and keeps a finished epic named', () => {
  const list = [run({ costUsd: 3, type: 'marvin:developer', model: 'claude-opus-5-5' }), run({ id: 'r2', costUsd: 1 })]
  const tiers = spendByTier(list)
  expect(tiers.map(t => [t.tier, Math.round(t.share * 100)])).toEqual([['heavy', 75], ['small', 25]])
  const header = headerSvg(632, 'M4 · Epic', { cost: 4, tokens: 1_800_000, time: 60_000 }, tiers, 'est. (rates 2026-11-16)', true)
  expect(header).toContain('data-tier="heavy"')
  expect(header).toContain('heavy 75%')
  expect(header).toContain('est. (rates 2026-11-16)')
  expect(header).toContain('M4 · Epic')
  expect(header).toContain('>Done</text>')
  expect(spendByTier([])).toEqual([])
})

test('bolder: the drawer lists only what the row does not say', () => {
  const rows: DetailRow[] = ['task', 'dispatch', 'gate', 'persona', 'model', 'steps', 'time', 'spend', 'report'].map(key => ({ key, label: key, value: key }))
  expect(drawerRows(run({ status: 'running' }), rows).map(r => r.key)).toEqual(['task', 'gate', 'time', 'spend', 'report'])
  // A finished run's ledger line drops the model, so its drawer keeps it.
  expect(drawerRows(run(), rows).map(r => r.key)).toEqual(['task', 'gate', 'model', 'time', 'spend', 'report'])
})

test('bolder: the compact strip marks a failure', () => {
  const strip = compactSvg(632, [run({ status: 'failed' }), run({ id: 'r2' })], [], { cost: 1, tokens: 1, time: 1 })
  expect(strip.match(/data-failed="1"/g)).toHaveLength(1)
})

// --- the pane, drawn: the drawer's rows and the terminal's done rows.

const PLUGIN = 'marvin-progress'
const S = '20261202T100000Z-0b6f2d1e-aaaa-bbbb-cccc-0123456789ab'
const PANE = { component: 'Pane', requestId: 'marvin-agents', props: { title: '', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const

function world(on: On): void {
  mock.clock(on, { now: Date.parse('2026-12-02T10:00:00Z') })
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
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'a1' }))
  on('turn.complete', ((_$: unknown, e: { answer: string }) => ({ text: e.answer })) as never)
}

type El = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
const flat = (node: unknown): string => {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  const el = node as El
  const own = el.type === 'Button' ? String(el.props?.label ?? '') : el.type === 'Svg' ? `${String(el.props?.alt ?? '')} ${String(el.props?.source ?? '')}` : ''
  return own + (el.children ?? []).map(flat).join(el.type === 'Box' ? ' ' : '')
}

async function oneRun($: Engine): Promise<void> {
  await $.tool.call({ tool: 'mcp__marvin-progress__progress', epic: 'E', tasks: [{ key: 'AOS-1', title: 'One', after: [] }] } as never)
  await $.agent.spawn({ tool_use_id: 't1', prompt: `Run report: ./.marvin/runs/${S}/AOS-1/20261202T100000Z-developer-small.md`, description: 'Wire it', subagentType: 'marvin:developer-small', provider: 'engine', parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  await $.tool.call({ tool: 'mcp__marvin-progress__step', agentId: 'a1', done: 2, total: 3, note: 'wiring' } as never)
}

test('bolder: the open drawer drops what the stage already shows', async ($, on) => {
  world(on)
  await oneRun($)
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...PANE } as never)
  await ui.press({ key: 'marvin-detail-a1' })
  const drawer = (await ui.findAll({ type: 'Svg' })).map(n => String(n.props.source)).find(src => src.includes('marvin:developer-small · small'))
  expect(drawer).toBeDefined()
  for (const label of ['Task', 'Gate', 'Time', 'Spend', 'Report']) expect(drawer).toContain(`>${label}</text>`)
  for (const label of ['Dispatch', 'Persona', 'Steps', 'Model']) expect(drawer).not.toContain(`>${label}</text>`)
  await ui.unmount()
})

test('bolder: the terminal draws no bar on a finished run', async ($, on) => {
  world(on)
  await oneRun($)
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...PANE } as never)
  let out = flat(await ui.drawn())
  expect(out).toMatch(/[█░]{6,}/) // the running run keeps its step bar
  await $.turn.complete({ agentId: 'a1', reason: 'answer', answer: 'done', usage: null } as never)
  out = flat(await ui.drawn())
  await ui.unmount()
  expect(out).toContain('✓ wiring')
  expect(out).not.toMatch(/[█░]{6,}/)
})
