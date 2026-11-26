import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { parseMarker } from './writer'
import { FakeFs, ROOT, WT, world } from './test-world'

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
    await $.tool.call({ tool: PROGRESS, epic: 'Throttled', tasks: KEYS.map(key => ({ key, title: key, after: [] })), closed: KEYS.slice(0, i + 1) } as never)
    await clock.advance(200)
  }
  expect(writesOf(fs)).toBe(1)
  await clock.advance(1100)
  expect(writesOf(fs)).toBe(2)
  // The one write carries the newest state.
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

test('fleet: blocked by a permission prompt', async ($, on) => {
  const fs = new FakeFs()
  on('tool.check', ((_$: unknown, e: { tool: string }) => ({ decision: e.tool === 'Bash' ? 'ask' : 'allow' })) as never)
  on('tool.call', { tool: 'Bash' }, async () => ({ result: 'ran' }))
  const clock = world(on, fs)
  await start($)
  await clock.settle()
  // A subagent's prompt is not the main session's: nothing blocks.
  expect(await $.tool.check({ tool: 'Bash', input: { command: 'ls' }, tool_use_id: 't0', agentId: 'a9' } as never)).toMatchObject({ decision: 'ask' })
  // A query (no tool_use_id) shows no prompt either.
  await $.tool.check({ tool: 'Bash', input: { command: 'ls' } } as never)
  await clock.advance(2100)
  expect(fs.status(`${ROOT}/.git`).blocked).toBeUndefined()
  // The main loop's real call resolving `ask`: blocked until the call resolves; the verdict passes through.
  expect(await $.tool.check({ tool: 'Bash', input: { command: 'ls' }, tool_use_id: 't1' } as never)).toMatchObject({ decision: 'ask' })
  await clock.advance(2100)
  expect(fs.status(`${ROOT}/.git`)).toMatchObject({ state: 'waiting', blocked: 'permission: Bash' })
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 't1' } as never)
  await clock.advance(2100)
  expect(fs.status(`${ROOT}/.git`)).toMatchObject({ state: 'idle' })
})
