import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { AgentRun } from '../../types'
import { bandModel } from '../band'
import { unitGroups } from '../pane'
import { FLEET_DEFAULT, setLang, tr } from '../state'
import { fleetTitle } from './pane'
import { readFleet } from './reader'
import { FakeFs, NOW, RESOURCE, ROOT, WT, child, ramSnap, snap, standIn, world } from './test-world'
import type { Opts } from './test-world'

const PLUGIN = 'marvin-progress'
const SURFACES = ['terminal', 'desktop'] as const
const PANE = { component: 'Pane', requestId: 'marvin-fleet', props: { title: '', isFocused: false, bodyColumns: 90, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as const
const AGENTS = { ...PANE, requestId: 'marvin-agents' } as const
const BAND = { component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns: 160, scroll: { offset: 0, bodyRows: 4 }, view: {} } } as const

// marvin's questions band as the shared-band rule draws it: `[next][mine]`, its segment last.
const questionsBelow = {
  name: 'questions-stub',
  tier: 'append',
  register(on: On) {
    on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
      const drawn = await next(e)
      const beneath = drawn && typeof drawn === 'object' && (drawn as { type?: string }).type !== 'engine' ? drawn : null
      const { Box, Button } = $.ui.resolve(e)
      return (
        <Box flexDirection="row">
          {beneath === null ? null : <Box flexShrink={1}>{beneath}</Box>}
          <Box key="questions-segment" flexShrink={0}>
            <Button key="questions-band" label="❓ 4 open questions" plain onPress={() => undefined} />
          </Box>
        </Box>
      )
    })
  },
} as const

type El = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
const flat = (node: unknown): string => {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  const el = node as El
  const own = el.type === 'Button' ? String(el.props?.label ?? '') : el.type === 'Svg' ? String(el.props?.source ?? '') : ''
  return own + (el.children ?? []).map(flat).join(el.type === 'Box' ? ' ' : '')
}

async function master($: Engine, on: On, fs: FakeFs, opts: Opts = {}) {
  const clock = world(on, fs, { role: 'master', ...opts })
  await $.session.start({ source: 'startup', cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
  await clock.settle()
  return clock
}

const drawn = async ($: Engine, surface: (typeof SURFACES)[number], at: typeof PANE | typeof BAND | typeof AGENTS): Promise<string> => {
  const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...at } as never)
  const out = flat(await ui.drawn())
  await ui.unmount()
  return out
}

const run = (id: string, description: string, key: string): AgentRun => ({
  id,
  agentId: id,
  type: 'marvin:developer',
  description,
  model: 'claude-opus-5-5',
  status: 'running',
  startedAt: NOW - 60_000,
  contextTokens: 120_000,
  contextMax: 1_000_000,
  tokens: 200_000,
  costUsd: 0.5,
  steps: 4,
  round: 1,
  link: { key, persona: 'developer' },
  gate: 'build',
})

// A child blocked on its person, written by this very mod: the session asks an
// AskUserQuestion, its own status file says so, and that file, put in a child's admin
// folder, sorts first in the master's pane and is never cut.
test('fleet: blocked first', async ($, on) => {
  const fs = new FakeFs()
  for (let i = 1; i <= 9; i++) child(fs, `wt-${i}`, `AOS-${i}`, snap({ epic: { key: `AOS-${i}`, title: `Epic ${i}` } }))
  let answer = () => undefined as unknown
  const asked = new Promise(resolve => (answer = resolve as () => unknown))
  on('tool.call', { tool: 'AskUserQuestion' }, async () => {
    await asked
    return { result: 'answered' }
  })
  const clock = await master($, on, fs)
  const pending = $.tool.call({ tool: 'AskUserQuestion', questions: [{ header: 'Pick a database', question: 'Which database?\nThe long body stays out.', options: [], multiSelect: false }] } as never)
  await clock.advance(2100)
  const own = fs.status(`${ROOT}/.git`)
  expect(own).toMatchObject({ state: 'waiting', blocked: 'Pick a database' })
  expect(fs.read(`${ROOT}/.git/marvin-progress.json`)).not.toContain('long body')

  fs.put(`${WT}/wt-z/marvin-fleet`, 'role=child\nepic=AOS-90\n')
  fs.put(`${WT}/wt-z/marvin-progress.json`, JSON.stringify({ ...own, epic: { key: 'AOS-90', title: 'Late epic' } }))
  await clock.advance(5000) // the next poll
  for (const surface of SURFACES) {
    const out = await drawn($, surface, PANE)
    expect(out).toContain('Pick a database')
    expect(out.indexOf('AOS-90')).toBeLessThan(out.indexOf('AOS-1'))
    expect(out).toContain('+2 more') // 10 epics: the waiting one plus 7 shown, 2 folded
    expect(out).not.toContain('Epic 9')
  }
  answer()
  await pending
  await clock.advance(2100)
  expect(fs.status(`${ROOT}/.git`)).toMatchObject({ state: 'idle' })
  expect(fs.status(`${ROOT}/.git`).blocked).toBeUndefined()
})

test('fleet: questions count', async ($, on) => {
  const fs = new FakeFs()
  child(fs, 'wt-a', 'AOS-1', snap({ epic: { key: 'AOS-1', title: 'First' } }))
  child(fs, 'wt-b', 'AOS-2', snap({ epic: { key: 'AOS-2', title: 'Second' } }))
  const row = (q: number, status: string, epic?: string) => ({ q, brief: `secret body ${q}`, status, ...(epic ? { epic } : {}), trusted: true })
  const questions = { isMaster: true, rows: [row(1, 'open', 'AOS-1'), row(2, 'gate', 'AOS-1'), row(3, 'open', 'AOS-1'), row(4, 'answered', 'AOS-1'), row(5, 'open', 'AOS-2'), row(6, 'open')] }
  const ran: string[] = []
  on('command.run', { command: 'marvin-questions' }, async () => {
    ran.push('marvin-questions')
    return { text: 'Questions pane opened.' }
  })
  await master($, on, fs, { questions })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...PANE } as never)
    expect((await ui.find({ key: 'fleet-q-AOS-1' }))?.props.label).toBe('❓3')
    expect((await ui.find({ key: 'fleet-q-AOS-2' }))?.props.label).toBe('❓1')
    expect(flat(await ui.drawn())).not.toContain('secret body')
    await ui.press({ key: 'fleet-q-AOS-1' })
    await ui.unmount()
  }
  expect(ran).toEqual(['marvin-questions', 'marvin-questions'])
})

test('fleet: expand', async ($, on) => {
  const fs = new FakeFs()
  const agents = [run('c1', 'Build the parser', 'AOS-11'), run('c2', 'Wire the CLI', 'AOS-12')]
  child(fs, 'wt-a', 'AOS-1', snap({ epic: { key: 'AOS-1', title: '<b>bold</b> & co' }, agents }))
  await master($, on, fs)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...PANE } as never)
    const before = flat(await ui.drawn())
    expect(before).not.toContain('Build the parser')
    if (surface === 'desktop') {
      // A child's title is data: escaped into the Svg, never markup.
      expect(before).toContain('&lt;b&gt;bold&lt;/b&gt; &amp; co')
      expect(before).not.toContain('<b>bold')
    }
    expect((await ui.find({ key: 'fleet-expand-AOS-1' }))?.props.label).toBe('▸ agents 2')
    await ui.press({ key: 'fleet-expand-AOS-1' })
    const after = flat(await ui.drawn())
    expect(after).toContain('Build the parser')
    expect(after).toContain('Wire the CLI')
    expect(after.indexOf('Wire the CLI')).toBeLessThan(after.indexOf('Build the parser')) // newest first, as the agents pane
    await ui.press({ key: 'fleet-expand-AOS-1' })
    expect(flat(await ui.drawn())).not.toContain('Build the parser')
    await ui.unmount()
  }
})

test('fleet: band segment', { plugins: [questionsBelow] }, async ($, on) => {
  const fs = new FakeFs()
  child(fs, 'wt-a', 'AOS-1', snap({ epic: { key: 'AOS-1', title: 'First' }, tasks: { done: 2, total: 4 } }))
  child(fs, 'wt-b', 'AOS-2', snap({ epic: { key: 'AOS-2', title: 'Second' }, tasks: { done: 3, total: 5 }, state: 'waiting', blocked: 'Approve the plan' }))
  const opened: string[] = []
  await master($, on, fs, { opened })
  expect(opened).toContain('marvin-fleet') // a master's pane opens by itself
  for (const surface of SURFACES) {
    const out = await drawn($, surface, BAND)
    expect(out).toContain('Fleet 2 epics · 5/9 · ⚑1 blocked')
    expect(out.indexOf('Fleet 2 epics')).toBeLessThan(out.indexOf('❓'))
    // The agents pane's header toggles to the fleet in a master.
    const agentsPane = await $.ui.mount({ plugin: PLUGIN, surface, ...AGENTS } as never)
    expect((await agentsPane.find({ key: 'marvin-view-fleet' }))?.props.label).toBe('Fleet')
    await agentsPane.unmount()
  }
})

test('fleet: not master', { plugins: [questionsBelow] }, async ($, on) => {
  const fs = new FakeFs()
  child(fs, 'wt-a', 'AOS-1', snap())
  const opened: string[] = []
  const clock = world(on, fs, { role: 'child', opened })
  await $.session.start({ source: 'startup', cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
  await clock.settle()
  await clock.advance(5000)
  // The file is still written (a later master can read it), with the marker's epic.
  expect(fs.status(`${ROOT}/.git`)).toMatchObject({ v: 1, epic: { key: 'AOS-99' } })
  expect(opened).not.toContain('marvin-fleet')
  for (const surface of SURFACES) {
    const out = await drawn($, surface, BAND)
    expect(out).not.toContain('Fleet')
    expect(out).toContain('❓')
    const agentsPane = await $.ui.mount({ plugin: PLUGIN, surface, ...AGENTS } as never)
    expect(await agentsPane.find({ key: 'marvin-view-fleet' })).toBeUndefined()
    await agentsPane.unmount()
  }
  expect((await $.command.run({ command: 'marvin-fleet' } as never)).text).toMatch(/not a fleet master/)
  expect(opened).not.toContain('marvin-fleet')
})

// ---------------------------------------------------------------------------
// Sub-session mode: the master marker says `mode=sub`; the units are its children.

const PROGRESS = 'mcp__marvin-progress__progress'
const plan = ($: Engine, closed: string[]) =>
  $.tool.call({
    tool: PROGRESS,
    milestone: 'Milestone 7',
    epic: 'Sub-session epic',
    tasks: [
      { key: 'AOS-1', title: 'Parser unit', after: [] },
      { key: 'AOS-2', title: 'CLI unit', after: [] },
      { key: 'AOS-3', title: 'Docs unit', after: [] },
      { key: 'AOS-20', title: 'Own small task', after: [] },
      { key: 'AOS-21', title: 'Another own task', after: [] },
    ],
    closed,
  } as never)

const units = (fs: FakeFs) => {
  child(fs, 'AOS-1-parser', 'AOS-1', snap({ epic: { key: 'AOS-1', title: 'Parser unit' } }), 'sub')
  child(fs, 'AOS-2-cli', 'AOS-2', snap({ epic: { key: 'AOS-2', title: 'CLI unit' } }), 'sub')
  child(fs, 'AOS-3-docs', 'AOS-3', snap({ epic: { key: 'AOS-3', title: 'Docs unit' } }), 'sub')
}

test('pane: sub title with milestone', async ($, on) => {
  const fs = new FakeFs()
  units(fs)
  const titles: string[] = []
  const clock = await master($, on, fs, { mode: 'sub', titles })
  expect(titles).toContain('Sub-sessions') // opened by itself before any flow: no milestone yet
  await plan($, [])
  await clock.settle()
  for (const surface of SURFACES) {
    const out = await drawn($, surface, PANE)
    expect(out).toContain('Sub-sessions · Milestone 7')
    expect(out).not.toContain('Fleet')
    const agentsPane = await $.ui.mount({ plugin: PLUGIN, surface, ...AGENTS } as never)
    expect((await agentsPane.find({ key: 'marvin-view-fleet' }))?.props.label).toBe('Sub-sessions')
    await agentsPane.unmount()
  }
  const sub = { ...FLEET_DEFAULT, isMaster: true, mode: 'sub' as const }
  for (const [lang, word] of [
    ['en', 'Sub-sessions'],
    ['ru', 'Подсессии'],
    ['he', 'תת-סשנים'],
  ] as const) {
    setLang(lang)
    expect(fleetTitle(sub, 'Milestone 7')).toBe(`${word} · Milestone 7`)
    expect(fleetTitle(sub, '')).toBe(word)
    expect(fleetTitle({ ...sub, mode: 'fleet' }, 'Milestone 7')).toBe(tr().fleet.pane)
  }
  setLang('en')
})

test('pane: RAM column hidden without a snapshot', async ($, on) => {
  const fs = new FakeFs()
  units(fs)
  const clock = await master($, on, fs, { mode: 'sub' })
  for (const surface of SURFACES) expect(await drawn($, surface, PANE)).not.toMatch(/RAM [\d–]/)
  fs.put(RESOURCE, JSON.stringify(ramSnap()))
  await clock.advance(5000) // the next poll
  for (const surface of SURFACES) {
    const out = await drawn($, surface, PANE)
    expect(out).toContain('RAM 812 MB 4%')
    expect(out).toContain('RAM 2.3 GB 14% ⚠') // over resource_run_max_pct: flagged, never held
    expect(out).toContain('RAM –') // a unit with no stack measured (another project's AOS-3 is not it)
    expect(out).not.toContain('4.9 GB') // another project's AOS-1 worktree, same key: never this row's
  }
  // A snapshot that fails its guard hides the column again.
  fs.put(RESOURCE, JSON.stringify(ramSnap({ v: 2 })))
  await clock.advance(5000)
  for (const surface of SURFACES) expect(await drawn($, surface, PANE)).not.toMatch(/RAM [\d–]/)
})

test('agents: running runs grouped by unit, finished left out', async ($, on) => {
  const fs = new FakeFs()
  const finished = (id: string, description: string, key: string): AgentRun => ({ ...run(id, description, key), status: 'done', endedAt: NOW - 1000 })
  child(fs, 'AOS-1-parser', 'AOS-1', snap({ epic: { key: 'AOS-1', title: 'Parser unit' }, agents: [finished('c0', 'Old finished run', 'AOS-10'), run('c1', 'Build the parser', 'AOS-11')] }), 'sub')
  child(fs, 'AOS-2-cli', 'AOS-2', snap({ epic: { key: 'AOS-2', title: 'CLI unit' }, agents: [run('c2', 'Wire the CLI', 'AOS-21')] }), 'sub')
  child(fs, 'AOS-3-docs', 'AOS-3', snap({ epic: { key: 'AOS-3', title: 'Docs unit' }, agents: [finished('c3', 'Only a finished run', 'AOS-30')] }), 'sub')
  const clock = await master($, on, fs, { mode: 'sub' })
  await $.agent.spawn({ tool_use_id: 't1', prompt: 'Build AOS-20.', description: 'Own build run', subagentType: 'marvin:developer', provider: 'engine', parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  await clock.settle()
  const { rows } = await readFleet(standIn(fs), ROOT)
  expect(unitGroups(rows).map(g => [g.key, g.runs.map(r => r.id)])).toEqual([
    ['AOS-1', ['c1']],
    ['AOS-2', ['c2']],
  ])
  for (const surface of SURFACES) {
    const out = await drawn($, surface, AGENTS)
    expect(out).toContain('Own build run')
    expect(out).toContain('AOS-1 · Parser unit · sub-session')
    expect(out).toContain('Build the parser')
    expect(out).toContain('Wire the CLI')
    expect(out).not.toContain('Old finished run')
    expect(out).not.toContain('Only a finished run')
    expect(out).not.toContain('AOS-3 · Docs unit')
    // The session's own runs first, then a heading per unit.
    expect(out.indexOf('Own build run')).toBeLessThan(out.indexOf('AOS-1 · Parser unit'))
    expect(out.indexOf('AOS-1 · Parser unit')).toBeLessThan(out.indexOf('Build the parser'))
    expect(out.indexOf('Build the parser')).toBeLessThan(out.indexOf('AOS-2 · CLI unit'))
  }
})

test('agents: a fleet master draws no unit groups', async ($, on) => {
  const fs = new FakeFs()
  child(fs, 'wt-a', 'AOS-1', snap({ epic: { key: 'AOS-1', title: 'First' }, agents: [run('c1', 'Build the parser', 'AOS-11')] }))
  await master($, on, fs)
  for (const surface of SURFACES) expect(await drawn($, surface, AGENTS)).not.toContain('Build the parser')
})

test('band: units x/y beside own tasks', async ($, on) => {
  const fs = new FakeFs()
  units(fs)
  const clock = await master($, on, fs, { mode: 'sub' })
  await plan($, ['AOS-1', 'AOS-20'])
  await clock.settle()
  for (const surface of SURFACES) {
    const out = await drawn($, surface, BAND)
    expect(out).toContain('units 1/3 · 1/2') // the units, then the orchestrator's own tasks
    expect(out).toContain('Sub-sessions 3')
  }
  // A merged unit's worktree is swept: its row leaves the pane, the task stays a unit.
  for (const k of [...fs.files.keys()]) if (k.startsWith(`${WT}/AOS-1-parser/`)) fs.files.delete(k)
  await clock.advance(5000)
  for (const surface of SURFACES) expect(await drawn($, surface, BAND)).toContain('units 1/3 · 1/2')
  // The model itself: no unit keys, no units.
  const f = { milestone: 'M', epic: 'E', tasks: ['AOS-1', 'AOS-2', 'AOS-20'].map(key => ({ key, title: key, after: [] })), closed: ['AOS-1'], done: 1, isFinished: false }
  expect(bandModel(f, [], true, 0, new Set(['AOS-1', 'AOS-2']))).toMatchObject({ units: { done: 1, total: 2 }, label: 'units 1/2 · 0/1' })
  expect(bandModel(f, [], true, 0)?.units).toBeUndefined()
  expect(bandModel(f, [], true, 0)?.label).toBe('1/3')
})

test('band: a fleet master counts no units', async ($, on) => {
  const fs = new FakeFs()
  child(fs, 'AOS-1-parser', 'AOS-1', snap(), undefined)
  const clock = await master($, on, fs)
  await plan($, ['AOS-1'])
  await clock.settle()
  for (const surface of SURFACES) {
    const out = await drawn($, surface, BAND)
    expect(out).not.toContain('units')
    expect(out).toContain('1/5')
  }
})
