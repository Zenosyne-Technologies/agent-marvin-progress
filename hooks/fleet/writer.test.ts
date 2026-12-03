import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { checkSnapshot } from './reader'
import { cap, capRun, isSuccessorOf, newWriter, parseMarker, writeSnapshotTo } from './writer'
import { FakeFs, NOW, ROOT, WT, snap, standIn, world } from './test-world'

const PROGRESS = 'mcp__marvin-progress__progress'
const STEP = 'mcp__marvin-progress__step'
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
  expect(parseMarker('role=child\nepic=AOS-12\n')).toEqual({ role: 'child', epic: 'AOS-12', mode: 'fleet' })
  expect(parseMarker('role=child\nepic=../etc\n')).toEqual({ role: 'child', mode: 'fleet' })
  expect(parseMarker('role=master\n')).toEqual({ role: 'master', mode: 'fleet' })
  expect(parseMarker('role=admin\n')).toBeNull()
})

// The kit's `mode=` line (progress-panel.md, "Fleet and sub-session seam"): an exact `mode=sub` line only.
test('marker: mode=sub parsed', () => {
  expect(parseMarker('role=child\nepic=AOS-12\nmode=sub\n')).toEqual({ role: 'child', epic: 'AOS-12', mode: 'sub' })
  expect(parseMarker('mode=sub\r\nrole=master\r\n')).toEqual({ role: 'master', mode: 'sub' })
  // A mode line names no role: alone it is still no marker this mod reads.
  expect(parseMarker('mode=sub\n')).toBeNull()
})

test('marker: no mode → fleet', () => {
  expect(parseMarker('role=master\n')?.mode).toBe('fleet')
  // Strict as the kit's `grep -qx 'mode=sub'`: no spaces round `=`, no other case, no other value.
  for (const line of ['mode=fleet', 'mode = sub', ' mode=sub', 'mode=sub ', 'mode=SUB', 'Mode=sub', 'mode=subs', 'mode=', '#mode=sub'])
    expect(parseMarker(`role=master\n${line}\n`)?.mode).toBe('fleet')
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
  expect(await pill.drawn()).toMatchObject({ type: 'engine' }) // drawn as it was (2.1.330 numbers the ref itself)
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

// Review Focus 5, reload-proof: the predecessor's session restarts (a reload, a respawn, a
// resume) AFTER its successor took the file over. Its first start is kept across the
// restart, so the successor (which first started later) keeps the row whatever the order
// of their restarts and writes.
test('fleet: a restarted predecessor still yields', async ($, on) => {
  const fs = new FakeFs()
  const clock = world(on, fs)
  await start($)
  await clock.settle()
  expect(fs.status(`${ROOT}/.git`)).toMatchObject({ session_id: 'sess-1', started: clock.now() })
  await clock.advance(10_000)
  const successor = newWriter(`${ROOT}/.git`, 'sess-2', clock.now())
  const $s = standIn(fs, () => clock.now())
  await writeSnapshotTo($s, successor, { ...fs.status(`${ROOT}/.git`), session_id: 'sess-2', updated: clock.now() })
  expect(fs.status(`${ROOT}/.git`).started).toBe(successor.startedAt)
  await clock.advance(20_000)
  await start($) // the predecessor reloads, long after the successor started
  await clock.settle()
  for (let i = 0; i < 3; i++) {
    await clock.advance(60_000) // the predecessor's heartbeat, then the successor's write
    await writeSnapshotTo($s, successor, { ...fs.status(`${ROOT}/.git`), session_id: 'sess-2', updated: clock.now() })
    expect(fs.status(`${ROOT}/.git`).session_id).toBe('sess-2')
  }
  await $.tool.call({ tool: PROGRESS, epic: 'Still here' } as never)
  await clock.advance(2100)
  expect(fs.status(`${ROOT}/.git`).session_id).toBe('sess-2')
  expect(successor.isYielded).toBe(false)
})

test('fleet: successor rule', () => {
  // Another session that first started later wins; earlier, missing or the same session never.
  expect(isSuccessorOf({ session_id: 'b', started: 2 }, 'a', 1)).toBe(true)
  expect(isSuccessorOf({ session_id: 'b', started: 1 }, 'a', 2)).toBe(false)
  expect(isSuccessorOf({ session_id: 'b' }, 'a', 1)).toBe(false)
  expect(isSuccessorOf({ session_id: 'a', started: 9 }, 'a', 1)).toBe(false)
  // A tie is broken by session id: exactly one of the two yields.
  expect([isSuccessorOf({ session_id: 'b', started: 5 }, 'a', 5), isSuccessorOf({ session_id: 'a', started: 5 }, 'b', 5)]).toEqual([true, false])
})

// Order-independent: the predecessor's write lands after its successor started but before
// the successor's first write. The successor must not take that write for a successor's.
test('fleet: a predecessor write between the successor start and its first write', async () => {
  const fs = new FakeFs()
  let now = NOW
  const $s = standIn(fs, () => now)
  const old = newWriter(`${ROOT}/.git`, 'old', NOW)
  const next = newWriter(`${ROOT}/.git`, 'next', NOW + 30_000)
  const snapOf = (id: string) => snap({ session_id: id, updated: now })
  now = NOW + 31_000
  await writeSnapshotTo($s, old, snapOf('old')) // the successor has started, not written yet
  now = NOW + 32_000
  await writeSnapshotTo($s, next, snapOf('next'))
  expect(fs.status(`${ROOT}/.git`).session_id).toBe('next')
  now = NOW + 95_000
  await writeSnapshotTo($s, old, snapOf('old'))
  expect(fs.status(`${ROOT}/.git`).session_id).toBe('next')
  expect([old.isYielded, next.isYielded]).toEqual([true, false])
})

// A worker's `step` call is model-written: the schema is advice, not a check. A hostile one
// keeps the row's previous counts and never makes the writer emit a file its own reader
// (the master) would drop whole.
test('fleet: a hostile step call keeps the snapshot readable', async ($, on) => {
  const fs = new FakeFs()
  const clock = world(on, fs)
  await start($)
  await clock.settle()
  await $.agent.spawn({ tool_use_id: 't-a', prompt: 'Do it.', description: 'work', subagentType: 'marvin:developer', provider: 'engine', parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  const step = (input: object) => $.tool.call({ tool: STEP, agentId: 'a1', ...input } as never)
  const row = async () => {
    await clock.advance(2100)
    const s = fs.status(`${ROOT}/.git`)
    expect(checkSnapshot(s)).not.toBeNull()
    return s.agents.find(a => a.agentId === 'a1')
  }
  expect(await step({ done: 1, total: 4, note: 'reading' })).toMatchObject({ result: 'ok' })
  expect(await row()).toMatchObject({ stepDone: 1, stepTotal: 4, stepNote: 'reading' })
  for (const bad of [{ total: 'x', done: 1e16 }, { total: Number.NaN, done: -3 }, { total: 2.5, done: Infinity }, { total: 1001, done: 1e300 }]) {
    await step({ ...bad, note: { evil: true } })
    expect(await row()).toMatchObject({ stepDone: 1, stepTotal: 4 })
    expect((await row())?.stepNote).toBeUndefined()
  }
  await step({ done: 2, note: `long ${'x'.repeat(500)}\u0007` })
  const r = await row()
  expect(r).toMatchObject({ stepDone: 2, stepTotal: 4 })
  expect(r?.stepNote?.length).toBeLessThanOrEqual(120)
  expect(r?.stepNote).not.toContain('\u0007')
})

test('fleet: capRun clamps every number into what the reader accepts', () => {
  const hostile = { id: 'r', type: 'marvin:developer', description: 'd', model: 'm', status: 'running', startedAt: Number.NaN, endedAt: Infinity, contextTokens: -1, contextMax: 1e300, tokens: 1e16, costUsd: -0.5, steps: Number.NaN, round: Infinity, stepDone: 1e16, stepTotal: -2, link: { key: 'AOS-1', persona: 'developer', attempt: 1e20 } } as never
  expect(checkSnapshot(snap({ agents: [capRun(hostile)] }))).not.toBeNull()
  // `started` is a number in range, or absent; anything else drops the file.
  expect(checkSnapshot({ ...snap(), started: 1e16 })).toBeNull()
  expect(checkSnapshot({ ...snap(), started: 'x' })).toBeNull()
  expect(checkSnapshot(snap({ started: NOW }))).not.toBeNull()
})

// C1 controls and the bidi embeddings, overrides and isolates: stripped by the writer,
// and a file holding one is dropped by the reader (one shared regex).
test('fleet: C1 and bidi controls', () => {
  for (const bad of ['\u0085', '\u009b31m', '‮', '‪', '⁦', '⁩']) {
    expect(cap(`a${bad}b`)).toBe(`a${bad.slice(1)}b`)
    expect(checkSnapshot(snap({ epic: { key: 'AOS-10', title: `x${bad}` } }))).toBeNull()
  }
  // Hebrew, a mark that is not an override, and an emoji stand.
  expect(checkSnapshot(snap({ epic: { key: 'AOS-10', title: 'צי ‎🦀' } }))).not.toBeNull()
})
