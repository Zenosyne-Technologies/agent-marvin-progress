import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { newWriter, parseMarker, writeSnapshotTo } from './writer'
import { FakeFs, ROOT, WT, standIn, world } from './test-world'

const PROGRESS = 'mcp__marvin-progress__progress'
const STATUS = `${ROOT}/.git/marvin-progress.json`
const TMP = `${STATUS}.tmp-sess-1`
const KEYS = ['AOS-1', 'AOS-2', 'AOS-3', 'AOS-4', 'AOS-5']

const start = ($: Engine, cwd = ROOT) => $.session.start({ source: 'startup', cwd, surface: 'terminal', isInteractive: true } as never)

// Each status write goes to the temp file first: counting those counts the writes.
const writesOf = (fs: FakeFs, tmp = TMP) => fs.writes.filter(p => p === tmp).length

test('fleet: throttle', async ($, on) => {
  const fs = new FakeFs()
  const clock = world(on, fs)
  await start($)
  await clock.settle()
  expect(writesOf(fs)).toBe(1) // the session start's own snapshot
  // Five changes inside one second: no write until two seconds after the last one.
  for (let i = 0; i < 5; i++) {
    await $.tool.call({ tool: PROGRESS, epic: 'Throttled\u0007', tasks: KEYS.map(key => ({ key, title: key, after: [] })), closed: KEYS.slice(0, i + 1) } as never)
    await clock.advance(200)
  }
  expect(writesOf(fs)).toBe(1)
  await clock.advance(1100)
  expect(writesOf(fs)).toBe(2)
  // The one write carries the newest state, its strings made safe (the bell is stripped).
  expect(fs.status(`${ROOT}/.git`)).toMatchObject({ v: 1, tasks: { done: 5, total: 5 }, epic: { title: 'Throttled' } })
  await clock.advance(5000)
  expect(writesOf(fs)).toBe(2) // nothing changed since: no further write before the heartbeat
  await clock.advance(60_000)
  expect(writesOf(fs)).toBe(3) // the 60 s heartbeat
})

test('fleet: atomic', async ($, on) => {
  // The main checkout: a temp file beside the status file, renamed over it.
  const fs = new FakeFs()
  const clock = world(on, fs)
  await start($)
  await clock.settle()
  expect(fs.moves).toEqual([[TMP, STATUS]])
  expect(fs.files.has(TMP)).toBe(false)
  expect(fs.status(`${ROOT}/.git`)).toMatchObject({ v: 1, session_id: 'sess-1', state: 'idle', ctx_pct: 0 })
})

test('fleet: atomic, worktree git-dir', async ($, on) => {
  // A worktree: the git-dir is the `.git` file's (relative) `gitdir:`, never the repo root's.
  const fs = new FakeFs()
  fs.put('/work/wt1/.git', 'gitdir: ../../repo/.git/worktrees/wt1\n')
  fs.put(`${WT}/wt1/marvin-fleet`, 'role=child\nepic=AOS-7\n')
  const clock = world(on, fs, { cwd: '/work/wt1' })
  await start($, '/work/wt1')
  await clock.settle()
  expect(fs.moves).toEqual([[`${WT}/wt1/marvin-progress.json.tmp-sess-1`, `${WT}/wt1/marvin-progress.json`]])
  expect(fs.status(`${WT}/wt1`).epic).toEqual({ key: 'AOS-7', title: '' })
  expect(fs.files.has(STATUS)).toBe(false)
})

test('fleet: atomic, no mv falls back', async ($, on) => {
  // `mv` refused (or `$.process` unavailable): the direct, non-atomic write still lands.
  const fs = new FakeFs()
  const clock = world(on, fs, { mvFails: true })
  await start($)
  await clock.settle()
  expect(fs.moves).toEqual([])
  expect(fs.status(`${ROOT}/.git`).v).toBe(1)
})

test('fleet: marker', () => {
  expect(parseMarker('role=child\nepic=AOS-12\n')).toEqual({ role: 'child', epic: 'AOS-12' })
  expect(parseMarker('role=child\nepic=../etc\n')).toEqual({ role: 'child' })
  expect(parseMarker('role=master\n')).toEqual({ role: 'master' })
  expect(parseMarker('role=admin\n')).toBeNull()
})

// A permission ⚑ only when a person is shown the prompt: the check's `approver` is a person
// and classic PermissionRequest fires for the dialog with no settings hook settling it.
test('fleet: permission flag only for a person', async ($, on) => {
  const fs = new FakeFs()
  let settle = false
  on('tool.check', ((_$: unknown, e: { tool: string }) => ({ decision: e.tool === 'Bash' ? 'ask' : 'allow' })) as never)
  on('classic.PermissionRequest', (() => (settle ? { decision: { behavior: 'allow' } } : {})) as never)
  on('classic.PermissionDenied', (() => ({})) as never)
  const clock = world(on, fs)
  await start($)
  await clock.settle()
  const check = (id: string, extra: object) => $.tool.check({ tool: 'Bash', input: { command: 'ls' }, tool_use_id: id, ...extra } as never)
  const dialog = () => $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'ls' } } as never)
  const status = async () => {
    await clock.advance(2100)
    return fs.status(`${ROOT}/.git`)
  }
  // Nobody to ask (headless), a host's callback, a subagent's loop, a query: never ⚑.
  for (const extra of [{}, { approver: 'host' }, { approver: 'person', agentId: 'a9' }]) {
    expect(await check('t0', extra)).toMatchObject({ decision: 'ask' }) // the verdict passes through
    await dialog()
    expect((await status()).blocked).toBeUndefined()
  }
  await $.tool.check({ tool: 'Bash', input: { command: 'ls' }, approver: 'person' } as never)
  await dialog()
  expect((await status()).blocked).toBeUndefined()
  // A person could be asked, but a settings hook settles the dialog: nobody waits.
  settle = true
  await check('t1', { approver: 'person' })
  await dialog()
  expect((await status()).blocked).toBeUndefined()
  // A person is shown the dialog: ⚑ until it is answered.
  settle = false
  await check('t2', { approver: 'person' })
  expect((await status()).blocked).toBeUndefined() // the mode may still settle it: not yet
  await dialog()
  expect(await status()).toMatchObject({ state: 'waiting', blocked: 'permission: Bash' })
  await $.classic.PermissionDenied({ tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 't2', reason: 'no' } as never)
  expect(await status()).toMatchObject({ state: 'idle' })
})

test('fleet: permission flag clears per call', async ($, on) => {
  const fs = new FakeFs()
  on('tool.check', (() => ({ decision: 'ask' })) as never)
  on('classic.PermissionRequest', (() => ({})) as never)
  on('tool.call', { tool: 'Write' }, async () => ({ result: 'written' }))
  const clock = world(on, fs)
  await start($)
  await clock.settle()
  const status = async () => {
    await clock.advance(2100)
    return fs.status(`${ROOT}/.git`)
  }
  for (const [id, tool] of [['t1', 'Bash'], ['t2', 'Write']] as const) {
    await $.tool.check({ tool, input: {}, tool_use_id: id, approver: 'person' } as never)
    await $.classic.PermissionRequest({ tool_name: tool, tool_input: {} } as never)
  }
  expect((await status()).blocked).toBe('permission: Bash')
  // The other call finishing does not clear Bash's prompt.
  await $.tool.call({ tool: 'Write', tool_use_id: 't2' } as never)
  expect((await status()).blocked).toBe('permission: Bash')
  // Bash runs (its run-in-background pill draws under it): answered, long before it ends.
  const pill = await $.ui.mount({ plugin: 'marvin-progress', surface: 'terminal', component: 'ToolProgress', props: { tool_use_id: 't1', kind: 'background_hint', hint: '(ctrl+b to run in background)' } } as never)
  expect(await pill.drawn()).toEqual({ type: 'engine', ref: 0 }) // drawn as it was
  await pill.unmount()
  expect(await status()).toMatchObject({ state: 'idle' })
})

// fleet.md's successor in the same worktree: this session (the predecessor, still open)
// yields for good once another session has written its git-dir's file after it started.
test('fleet: a predecessor session yields', async ($, on) => {
  const fs = new FakeFs()
  const clock = world(on, fs)
  await start($)
  await clock.settle()
  expect(writesOf(fs)).toBe(1)
  await clock.advance(10_000)
  const successor = newWriter(`${ROOT}/.git`, 'sess-2', clock.now())
  await writeSnapshotTo(standIn(fs, clock.now()), successor, { ...fs.status(`${ROOT}/.git`), session_id: 'sess-2', updated: clock.now() })
  for (let i = 0; i < 3; i++) await clock.advance(60_000) // three heartbeats
  await $.tool.call({ tool: PROGRESS, epic: 'Still here' } as never)
  await clock.advance(2100)
  expect(fs.status(`${ROOT}/.git`).session_id).toBe('sess-2')
  expect(writesOf(fs)).toBe(1)
})
