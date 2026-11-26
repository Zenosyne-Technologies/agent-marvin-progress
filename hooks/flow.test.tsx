import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { gateStrip, mergeFlow, taskStates } from './flow'
import { parseVerdict } from './verdict'

const PLUGIN = 'marvin-progress'
const PROGRESS = 'mcp__marvin-progress__progress'
const SURFACES = ['terminal', 'desktop'] as const
const BAND = { component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns: 120, scroll: { offset: 0, bodyRows: 4 }, view: {} } } as const
const PANE = { component: 'Pane', requestId: 'marvin-agents', props: { title: '', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as const
const S = '20261126T000000Z-0b6f2d1e-aaaa-bbbb-cccc-0123456789ab'
const BRIEFING = 'Path: `.marvin/runs/<session>/<KEY|adhoc>/<UTC timestamp>-<persona>[-<rung>][-a<attempt>][-<slice>].md`'

// A repo whose briefing.md is or is not Marvin's (the run-state hooks' own gate), a
// clock, and a spawn bottom that names each run a1, a2, ...
function world(on: On, briefing = BRIEFING): void {
  mock.clock(on, { now: Date.parse('2026-11-26T02:00:00Z') })
  mock.store(on)
  mock.env(on, { HOME: '/nowhere', LANG: 'en_US.UTF-8' })
  on('process.run', () => ({ value: { exitCode: 14, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.repo', () => ({ value: { root: '/repo', remote: null, internal: false } }) as never)
  on('fs.read', ((_$: unknown, e: { path: string }) => {
    if (e.path === '/repo/.marvin/agents/briefing.md') return { value: briefing }
    throw new Error(`no file ${e.path}`)
  }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.render', () => ({ type: 'engine', ref: 0 }) as never)
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: `a${++n}` }))
  on('turn.complete', ((_$: unknown, e: { answer: string }) => ({ text: e.answer })) as never)
}

let spawned = 0
const spawn = async ($: Engine, type: string, prompt: string): Promise<string> => {
  spawned++
  await $.agent.spawn({ tool_use_id: `t${spawned}`, prompt, description: `${type} run`, subagentType: type, provider: 'engine', parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  return ''
}

const runPath = (key: string, name: string) => `.marvin/runs/${S}/${key}/20261126T0${String(spawned).padStart(5, '0')}Z-${name}.md`
const brief = (key: string, name: string) => `Do the work.\nRun report: ${runPath(key, name)}\nFINAL MESSAGE: TRACKER:`

const complete = ($: Engine, agentId: string, answer: string, reason = 'answer') =>
  ($.turn.complete as (e: unknown) => Promise<unknown>)({ agentId, reason, answer, durationMs: 1, isAborted: false, turnId: `turn-${agentId}` })

// Every string the drawing holds, in order: texts, button labels and Svg sources.
const flat = (node: unknown): string => {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  const el = node as { type?: string; props?: Record<string, unknown>; children?: unknown[] }
  const own = el.type === 'Button' ? String(el.props?.label ?? '') : el.type === 'Svg' ? String(el.props?.source ?? '') : ''
  return own + (el.children ?? []).map(flat).join(el.type === 'Box' ? ' ' : '')
}

const drawn = async ($: Engine, surface: (typeof SURFACES)[number], at: typeof BAND | typeof PANE): Promise<string> => {
  const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...at } as never)
  const out = flat(await ui.drawn())
  await ui.unmount()
  return out
}

test('flow: worker call ignored', async ($, on) => {
  world(on)
  const tasks = [{ key: 'AOS-1', title: 'One', after: [] }, { key: 'AOS-2', title: 'Two', after: ['AOS-1'] }]
  expect(await $.tool.call({ tool: PROGRESS, epic: 'Panel', tasks } as never)).toMatchObject({ result: 'ok: 0/2' })
  const hijack = await $.tool.call({ tool: PROGRESS, agentId: 'a9', epic: 'Hijacked', closed: ['AOS-1'], finished: true } as never)
  expect(hijack).toMatchObject({ result: 'ignored: only the main session reports the flow' })
  expect(await $.tool.call({ tool: PROGRESS } as never)).toMatchObject({ result: 'ok: 0/2' })
  for (const surface of SURFACES) expect(await drawn($, surface, BAND)).not.toContain('Hijacked')
})

test('flow: closed', async ($, on) => {
  world(on)
  const tasks = [{ key: 'AOS-12', title: 'One', after: [] }, { key: 'AOS-13', title: 'Two', after: [] }]
  await $.tool.call({ tool: PROGRESS, milestone: 'M1', epic: 'Panel', tasks } as never)
  expect(await $.tool.call({ tool: PROGRESS, closed: ['AOS-12'] } as never)).toMatchObject({ result: 'ok: 1/2' })
  // Closing a key twice counts it once.
  expect(await $.tool.call({ tool: PROGRESS, closed: ['AOS-12'] } as never)).toMatchObject({ result: 'ok: 1/2' })
  for (const surface of SURFACES) expect(await drawn($, surface, BAND)).toContain('1/2')
  // Pure: fields left out keep their value; a new epic is a new flow.
  const f = mergeFlow(null, { epic: 'E', tasks, closed: ['AOS-12'] })
  expect(f.done).toBe(1)
  expect(mergeFlow(f, { closed: ['AOS-13'] })).toMatchObject({ epic: 'E', done: 2, closed: ['AOS-12', 'AOS-13'] })
  expect(mergeFlow(f, { epic: 'Next' })).toMatchObject({ epic: 'Next', done: 0, tasks: [] })
  expect(mergeFlow(f, { finished: true }).isFinished).toBe(true)
})

test('gate strip', async ($, on) => {
  world(on)
  await spawn($, 'marvin:developer', brief('AOS-12', 'developer'))
  await complete($, 'a1', 'Built.\nTRACKER: none')
  await spawn($, 'marvin:validator-completion', brief('AOS-12', 'validator-completion'))
  await complete($, 'a2', 'All DoD rows hold.\nVERDICT: PASS\nTRACKER: none')
  await spawn($, 'marvin:validator-security', brief('AOS-12', 'validator-security'))
  for (const surface of SURFACES) {
    const pane = await drawn($, surface, PANE)
    expect(pane).toContain('AOS-12')
    expect(pane).toContain('build ✓ › completion ✓ › security ● › document ○')
    expect(await drawn($, surface, BAND)).toContain('AOS-12 › validate-security')
  }
})

test('gate bounce', async ($, on) => {
  world(on)
  await spawn($, 'marvin:developer', brief('AOS-12', 'developer'))
  await complete($, 'a1', 'Built.')
  await spawn($, 'marvin:validator-completion', brief('AOS-12', 'validator-completion'))
  await complete($, 'a2', 'src/x.ts:1 — DoD row 2 unmet FAIL\nVERDICT: FAIL')
  // FAIL sends the task back to build.
  for (const surface of SURFACES) expect(await drawn($, surface, BAND)).toContain('AOS-12 › validate-completion ✗ › build')
  await spawn($, 'marvin:developer', brief('AOS-12', 'developer'))
  for (const surface of SURFACES) {
    expect(await drawn($, surface, BAND)).toContain('AOS-12 › build ~2')
    expect(await drawn($, surface, PANE)).toContain('build ● › completion ○')
  }
})

test('round: session-local', async ($, on) => {
  world(on)
  await spawn($, 'marvin:developer', brief('AOS-12', 'developer'))
  await complete($, 'a1', 'Built.')
  await spawn($, 'marvin:developer', brief('AOS-12', 'developer'))
  for (const surface of SURFACES) expect(await drawn($, surface, BAND)).toContain('AOS-12 › build ~2')
  // The ledger's own numbering, when the path carries it, is drawn as is.
  await spawn($, 'marvin:escalation-high', brief('AOS-13', 'escalation-high-high-a3'))
  for (const surface of SURFACES) {
    expect(await drawn($, surface, BAND)).toContain('AOS-13 › build r3')
    expect(await drawn($, surface, PANE)).toContain('rung high')
  }
})

test('non-marvin session', async ($, on) => {
  world(on, '# briefing\nNo run folders here.')
  await spawn($, 'marvin:developer', brief('AOS-12', 'developer'))
  for (const surface of SURFACES) {
    // No band: the bottom's own node comes back unchanged.
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...BAND } as never)
    expect(await ui.drawn()).toEqual({ type: 'engine', ref: 0 })
    await ui.unmount()
    // The generic panel: the run is listed, not grouped under a key or a gate strip.
    const pane = await drawn($, surface, PANE)
    expect(pane).toContain('marvin:developer run')
    expect(pane).not.toContain('build ●')
  }
  // `progress` still draws the band.
  await $.tool.call({ tool: PROGRESS, epic: 'Side work' } as never)
  for (const surface of SURFACES) expect(await drawn($, surface, BAND)).toContain('Side work')
})

test('unlinked: a marvin brief without a run path changes no task state', async ($, on) => {
  world(on)
  await spawn($, 'marvin:developer', brief('AOS-12', 'developer'))
  await spawn($, 'marvin:validator-security', 'Validate it. No report path given.')
  for (const surface of SURFACES) {
    const pane = await drawn($, surface, PANE)
    expect(pane).toContain('unlinked')
    expect(pane).toContain('build ● › completion ○')
    expect(await drawn($, surface, BAND)).toContain('AOS-12 › build ~1')
  }
})

test('verdict: missing draws done, verdict ? and changes no task state', async ($, on) => {
  world(on)
  await spawn($, 'marvin:developer', brief('AOS-12', 'developer'))
  await complete($, 'a1', 'Built.')
  await spawn($, 'marvin:validator-completion', brief('AOS-12', 'validator-completion'))
  await complete($, 'a2', 'Looked fine.\nTRACKER: none')
  for (const surface of SURFACES) {
    const pane = await drawn($, surface, PANE)
    expect(pane).toContain('verdict ?')
    expect(pane).toContain('build ✓ › completion ? › security ○')
    expect(await drawn($, surface, BAND)).toContain('AOS-12 › validate-completion')
  }
})

test('verdict: visual NOTES is advisory, never blocking', async ($, on) => {
  world(on)
  for (const [i, name] of ['developer', 'validator-completion', 'validator-security', 'validator-visual'].entries()) {
    await spawn($, `marvin:${name}`, brief('AOS-12', name))
    await complete($, `a${i + 1}`, name === 'validator-visual' ? 'Spacing off.\nVERDICT: NOTES' : 'ok\nVERDICT: PASS')
  }
  for (const surface of SURFACES) expect(await drawn($, surface, PANE)).toContain('security ✓ › visual △ › document ○')
  // Pure: the task passed its last gate.
  const runs = [
    { id: 'a1', type: 'marvin:validator-visual', description: '', model: '', status: 'done', startedAt: 1, contextTokens: 0, contextMax: 1, tokens: 0, costUsd: 0, steps: 0, round: 1, link: { key: 'K-1', persona: 'validator-visual' }, gate: 'validate-visual', verdict: 'NOTES' },
  ] as never
  expect(taskStates(runs, null)[0]).toMatchObject({ key: 'K-1', gate: 'validate-visual', status: 'passed' })
  expect(gateStrip(runs, 'K-1')).toContain('visual △')
})

// The visual validator is advisory: its values are PASS|NOTES, so a FAIL (which the kit gate
// lets through on its re-fire) is no verdict and never sends the task back to build.
test('verdict: visual FAIL never bounces', async ($, on) => {
  world(on)
  for (const [i, name] of ['developer', 'validator-completion', 'validator-security', 'validator-visual'].entries()) {
    await spawn($, `marvin:${name}`, brief('AOS-12', name))
    await complete($, `a${i + 1}`, name === 'validator-visual' ? 'Looks off.\nVERDICT: FAIL' : name === 'developer' ? 'Built.' : 'ok\nVERDICT: PASS')
  }
  expect(parseVerdict('VERDICT: FAIL', 'validate-visual')).toBeNull()
  for (const surface of SURFACES) {
    const pane = await drawn($, surface, PANE)
    expect(pane).toContain('security ✓ › visual ? › document ○')
    expect(pane).toContain('verdict ?')
    const band = await drawn($, surface, BAND)
    expect(band).toContain('AOS-12 › validate-visual')
    expect(band).not.toContain('✗')
  }
})

// Completion and security say PASS|FAIL: a NOTES from them is no verdict, never a pass.
test('verdict: completion NOTES is ?', async ($, on) => {
  world(on)
  await spawn($, 'marvin:developer', brief('AOS-12', 'developer'))
  await complete($, 'a1', 'Built.')
  await spawn($, 'marvin:validator-completion', brief('AOS-12', 'validator-completion'))
  await complete($, 'a2', 'Some notes.\nVERDICT: NOTES')
  expect(parseVerdict('VERDICT: NOTES', 'validate-completion')).toBeNull()
  expect(parseVerdict('VERDICT: NOTES', 'validate-security')).toBeNull()
  expect(parseVerdict('VERDICT: NOTES', 'validate-visual')).toBe('NOTES')
  expect(parseVerdict('VERDICT: FAIL', 'validate-security')).toBe('FAIL')
  for (const surface of SURFACES) {
    const pane = await drawn($, surface, PANE)
    expect(pane).toContain('build ✓ › completion ? › security ○')
    expect(pane).toContain('verdict ?')
    expect(await drawn($, surface, BAND)).toContain('AOS-12 › validate-completion')
  }
})

// A validator whose turn ended in an error carries no verdict, whatever its text: the row
// shows the error, the task stays where the spawn put it, and nothing bounces.
test('verdict: errored validator changes no task state', async ($, on) => {
  world(on)
  await spawn($, 'marvin:developer', brief('AOS-12', 'developer'))
  await complete($, 'a1', 'Built.')
  await spawn($, 'marvin:validator-completion', brief('AOS-12', 'validator-completion'))
  await complete($, 'a2', 'VERDICT: FAIL', 'error')
  for (const surface of SURFACES) {
    const pane = await drawn($, surface, PANE)
    expect(pane).toContain('build ✓ › completion ? › security ○')
    expect(pane).toContain('error')
    const band = await drawn($, surface, BAND)
    expect(band).toContain('AOS-12 › validate-completion')
    expect(band).not.toContain('✗')
  }
})

// A non-empty `tasks` whose entries are all invalid says nothing: the plan stands. `[]` clears it.
test('flow: an all-invalid task list keeps the plan', () => {
  const f = mergeFlow(null, { epic: 'E', tasks: [{ key: 'AOS-1', title: 'One', after: [] }] })
  expect(mergeFlow(f, { tasks: [{ title: 'no key' }, 7, { key: '../x', title: 'bad' }] }).tasks.map(t => t.key)).toEqual(['AOS-1'])
  expect(mergeFlow(f, { tasks: [] }).tasks).toEqual([])
})

// The safety net counts a `marvin:*` Agent call only until its spawn: a foreground dispatch
// lasts the whole run, and from the spawn on the run itself is what the band counts.
test('flow: a foreground dispatch is counted once', async ($, on) => {
  world(on)
  const gate = () => {
    let open = () => undefined as unknown
    const shut = new Promise(resolve => (open = resolve as () => unknown))
    return { shut, open }
  }
  const reached = gate()
  const running = gate()
  // Core's Agent tool, foreground: it returns only once the run has finished.
  on('tool.call', { tool: 'Agent' }, async () => {
    reached.open()
    await running.shut
    return { result: 'done' }
  })
  const call = $.tool.call({ tool: 'Agent', tool_use_id: 'fg-1', subagent_type: 'marvin:developer', description: 'unlinked run', prompt: 'Do it.' } as never)
  await reached.shut
  expect(await drawn($, 'terminal', BAND)).toContain('1 dispatching') // before the spawn: the net shows it
  await $.agent.spawn({ tool_use_id: 'fg-1', prompt: 'Do it.', description: 'unlinked run', subagentType: 'marvin:developer', provider: 'engine', parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  for (const surface of SURFACES) expect(await drawn($, surface, BAND)).not.toContain('dispatching') // spawned: the run counts, the net no longer
  running.open()
  await call
  for (const surface of SURFACES) expect(await drawn($, surface, BAND)).not.toContain('dispatching')
})
