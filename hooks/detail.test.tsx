import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { AgentRun } from '../types'
import { MAX_OPEN, detailHeight, detailRows, fmtClock, isOpenRun } from './detail'
import { fitMeta, metaVariants, plannedHead, plannedVariants, tierHead, tierLineSvg } from './pane-svg'
import { LINE_H, textWidth } from './draw'
import { capRun } from './fleet/writer'
import { FakeFs, NOW, ROOT, child, snap, world as fleetWorld } from './fleet/test-world'
import { PANEL_DEFAULT } from './state'

// Agent cards (AOS-367): every row's second line leads with its persona and tier, and a
// press opens the run's card with only what the mod knows about the run. Nothing of the
// brief is kept but its run-report path. No hover reveals a name (v0.2.1 dropped the chip).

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
  on('turn.complete', ((_$: unknown, e: { answer: string }) => ({ text: e.answer })) as never)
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

test('detail: no hover chips', async ($, on) => {
  world(on)
  await validator($)
  for (const surface of SURFACES) {
    for (const at of [PANE, BAND]) {
      const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...at } as never)
      // Nothing is revealed by hover any more (v0.3.2): not even the Details press, which is always in view.
      expect(revealText(await ui.drawn())).toEqual([])
      if (at === PANE) {
        await ui.press({ key: 'compact' })
        expect(revealText(await ui.drawn())).toEqual([])
        await ui.press({ key: 'compact' })
      }
      await ui.unmount()
    }
  }
})

test('detail: persona line', async ($, on) => {
  world(on)
  await validator($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...PANE } as never)
    const out = flat(await ui.drawn())
    if (surface === 'desktop') {
      // The persona leads the line in the tier's colour, the meta after it.
      // The tier colour is the fill; its ink class (a readable shade, per scheme) is named after the colour.
      expect(out).toMatch(/<tspan fill="(#[0-9A-Fa-f]{6})" class="ink-[0-9a-f]{6}" font-weight="600">validator-security · heavy<\/tspan><tspan class="s">  ·  Opus 5\.5  ·  r2/)
    } else {
      expect(out).toContain('validator-security · heavy · Opus 5.5 · r2')
    }
    // The planned task's line names its persona too, never the `marvin:` prefix.
    expect(out).not.toContain('marvin:validator-security · heavy')
    await ui.unmount()
  }
})

test('detail: persona line narrows', async () => {
  const run: AgentRun = { id: 'n1', type: 'marvin:validator-completion', description: '', model: 'claude-opus-5-5', effort: 'medium', status: 'running', startedAt: 0, contextTokens: 0, contextMax: 1, tokens: 0, costUsd: 0, steps: 0, round: 2, link: { key: 'AOS-1', persona: 'validator-completion' }, gate: 'validate-completion' }
  expect(tierHead(run)).toBe('validator-completion · heavy')
  expect(tierHead({ ...run, type: 'general-purpose', model: 'claude-opus-5-5' })).toBe('general-purpose · heavy')
  expect(tierHead({ ...run, type: 'my-plugin:helper', model: 'x' })).toBe('my-plugin:helper') // another plugin keeps its prefix; no tier known
  // Effort goes first, then the model; the round stays.
  expect(metaVariants(run)).toEqual([['Opus 5.5 · medium', 'r2'], ['Opus 5.5', 'r2'], ['r2']])
  expect(metaVariants({ ...run, effort: undefined })).toEqual([['Opus 5.5', 'r2'], ['r2']])
  const pick = (room: number) => fitMeta(metaVariants(run), m => m.join(' · ').length <= room)
  expect(pick(40)).toEqual(['Opus 5.5 · medium', 'r2'])
  expect(pick(14)).toEqual(['Opus 5.5', 'r2'])
  expect(pick(4)).toEqual(['r2'])
  expect(pick(0)).toEqual(['r2']) // the barest, cut at its end by the caller
  // The desktop line, its widths measured as it measures them: the head whole at every width.
  const line = (textW: number) => tierLineSvg(500, textW, tierHead(run), metaVariants(run), '#123456', 'class="s"')
  // Half a pixel over the exact sum, so float rounding never decides a boundary.
  const need = (meta: string) => textWidth(tierHead(run), 11) + textWidth('  ·  ', 11) + textWidth(meta, 11) + 0.5
  const full = need('Opus 5.5 · medium  ·  r2')
  const noEffort = need('Opus 5.5  ·  r2')
  for (const textW of [full, noEffort, need('r2'), 40]) expect(line(textW)).toContain('>validator-completion · heavy</tspan>')
  expect(line(full)).toContain('Opus 5.5 · medium  ·  r2')
  expect(line(full - 1)).toContain('Opus 5.5  ·  r2')
  expect(line(full - 1)).not.toContain('medium')
  expect(line(noEffort - 1)).not.toContain('Opus')
  expect(line(noEffort - 1)).toContain('r2')
  // A planned task: its persona leads, bare; no persona, the tier alone.
  const task = { key: 'AOS-2', title: 'T', size: 'm' as const, persona: 'marvin:developer', after: ['AOS-1'] }
  expect(plannedHead(task)).toBe('developer')
  expect(plannedHead({ ...task, persona: undefined })).toBe('unassigned')
  expect(plannedVariants(task)).toEqual([['size m', 'after AOS-1']])
})

// The architect's live view of v0.2.0 (AOS-367): a finished run read `0/4` beside a full
// bar, the Details button sat out past the card's frame, and the cost tile cut its label.
test('detail: live view fixes', async ($, on) => {
  world(on)
  await validator($)
  // Running: its stage headlines the dispatch, the count stands.
  let ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...PANE } as never)
  let out = flat(await ui.drawn())
  expect(out).toContain('font-size="15" font-weight="700">Security review</text>') // the stage's headline, drawn and uncovered
  expect(out).toContain('2/4 · checking inputs')
  // The Details press sits in the row's top trailing corner, always in view (no hover reveals it).
  expect(reveals(await ui.drawn())).toEqual([])
  const press = await ui.find({ key: 'marvin-detail-a1' })
  expect(press?.props.label).toBe('▸ Details')
  // The cost figure names no rates; the rates read in the header's legend, never beside Collapse.
  expect(out).toContain('Cost (est.)')
  expect(out).not.toContain('Cost · est.')
  expect(out).toMatch(/est\. \((built-in rates|rates [0-9-]+)\)<\/text>/)
  expect(await ui.find({ type: 'Text', text: /^est\. \(/ })).toBeUndefined()
  await ui.unmount()
  // Finished at 2/4 reported: a tick and the last note, never the stale count.
  await ($.turn.complete as (e: unknown) => Promise<unknown>)({ agentId: 'a1', reason: 'answer', answer: 'VERDICT: PASS', durationMs: 1, isAborted: false, turnId: 'turn-a1' })
  for (const surface of SURFACES) {
    ui = await $.ui.mount({ plugin: PLUGIN, surface, ...PANE } as never)
    out = flat(await ui.drawn())
    expect(out).toContain('✓ checking inputs')
    expect(out).not.toContain('2/4')
    await ui.press({ key: 'marvin-detail-a1' })
    expect(flat(await ui.drawn())).toContain('✓ checking inputs')
    expect(flat(await ui.drawn())).not.toContain('2/4')
    await ui.press({ key: 'marvin-detail-a1' })
    await ui.unmount()
  }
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
      // The desktop's Details press is always in view: nothing waits for the pointer.
      expect(button?.props.label).toBe('▸ Details')
      expect(revealText(await ui.drawn())).toEqual([])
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
    expect(revealText(await ui.drawn())).toEqual([])
    await ui.press({ key: 'fleet-expand-AOS-1' })
    await ui.press({ key: 'fleet-detail-c1' })
    const open = flat(await ui.drawn())
    expect(open).toContain('build · r1')
    expect(open).toContain('developer · heavy') // the child run's line names its persona
    expect(open).toContain('Build the parser')
    await ui.press({ key: 'fleet-detail-c1' })
    await ui.press({ key: 'fleet-expand-AOS-1' })
    await ui.unmount()
  }
})
