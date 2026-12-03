import { expect, test } from 'claude-code/testing'

import { STALE_MS, checkSnapshot, gateLabel, projectOf, readFleet, readResource, withRam } from './reader'
import { newWriter, writeSnapshotTo } from './writer'
import type { AgentRun } from '../../types'
import { FakeFs, NOW, RESOURCE, ROOT, WT, child, questionsRead, ramSnap, snap, standIn } from './test-world'

const RUN: AgentRun = { id: 'r1', type: 'marvin:developer', description: 'Build', model: 'claude-opus-5-5', status: 'running', startedAt: NOW, contextTokens: 0, contextMax: 1_000_000, tokens: 0, costUsd: 0, steps: 0, round: 1 }

test('fleet: two children + one no data', async () => {
  const fs = new FakeFs()
  child(fs, 'wt-a', 'AOS-1', snap({ epic: { key: 'AOS-1', title: 'First' } }))
  child(fs, 'wt-b', 'AOS-2', snap({ epic: { key: 'AOS-2', title: 'Second' }, tasks: { done: 2, total: 4 } }))
  child(fs, 'wt-c', 'AOS-3', null) // a marker, no status file: the child has no mod or has not started
  fs.put(`${WT}/wt-d/HEAD`, 'ref: x\n') // an admin folder with no marker: not a child
  fs.put(`${WT}/wt-e/marvin-fleet`, 'role=master\n') // not a child either
  const { rows, dropped } = await readFleet(standIn(fs), ROOT)
  expect(rows.map(r => [r.epic, r.snapshot?.epic?.title ?? null, r.stale])).toEqual([
    ['AOS-1', 'First', false],
    ['AOS-2', 'Second', false],
    ['AOS-3', null, false],
  ])
  expect(dropped).toEqual([])
  // No worktrees folder at all: no rows.
  expect(await readFleet(standIn(new FakeFs()), ROOT)).toEqual({ rows: [], dropped: [] })
})

test('fleet: stale', async () => {
  const fs = new FakeFs()
  child(fs, 'wt-a', 'AOS-1', snap({ updated: NOW - 181_000 }))
  child(fs, 'wt-b', 'AOS-2', snap({ updated: NOW - 179_000 }))
  expect(STALE_MS).toBe(180_000)
  // A fresh waiting child sorts first; a stale one's state is not guessed, so it does not.
  child(fs, 'wt-c', 'AOS-3', snap({ state: 'waiting', blocked: 'Pick one' }))
  child(fs, 'wt-d', 'AOS-0', snap({ state: 'waiting', blocked: 'Old question', updated: NOW - 200_000 }))
  const { rows } = await readFleet(standIn(fs), ROOT)
  expect(rows.map(r => [r.epic, r.stale])).toEqual([
    ['AOS-3', false],
    ['AOS-0', true],
    ['AOS-1', true],
    ['AOS-2', false],
  ])
})

test('fleet: symlink refused', async () => {
  const fs = new FakeFs()
  // A status file that is a link (to a valid snapshot elsewhere): skipped, named.
  child(fs, 'wt-a', 'AOS-1', null)
  fs.put('/elsewhere/progress.json', JSON.stringify(snap()))
  fs.links.set(`${WT}/wt-a/marvin-progress.json`, '/elsewhere/progress.json')
  // A marker that is a link: no row, named.
  fs.put('/elsewhere/marker', 'role=child\nepic=AOS-2\n')
  fs.links.set(`${WT}/wt-b/marvin-fleet`, '/elsewhere/marker')
  fs.put(`${WT}/wt-b/HEAD`, 'ref: x\n')
  // An admin folder that is itself a link: named, never entered.
  fs.links.set(`${WT}/wt-c`, '/elsewhere')
  const { rows, dropped } = await readFleet(standIn(fs), ROOT)
  expect(rows.map(r => [r.epic, r.snapshot])).toEqual([['AOS-1', null]])
  expect(dropped).toEqual(['wt-a (status file: symbolic link)', 'wt-b (marker: symbolic link)', 'wt-c (symbolic link)'])
})

test('fleet: oversized dropped', async () => {
  const fs = new FakeFs()
  child(fs, 'wt-a', 'AOS-1', snap({ state: 'waiting', blocked: 'x'.repeat(121) })) // over the 120 cap
  child(fs, 'wt-b', 'AOS-2', { ...snap(), v: 2 } as never) // an unknown schema version
  child(fs, 'wt-c', 'AOS-3', '{"v":1,') // half a file
  child(fs, 'wt-d', 'AOS-4', JSON.stringify(snap()) + ' '.repeat(300 * 1024)) // past the size bound
  child(fs, 'wt-e', 'AOS-5', snap({ crew: [{ persona: 'marvin:developer', avatar: '<script>' }] })) // off the costume list
  fs.put(`${WT}/wt-f/marvin-fleet`, 'role=child\nepic=$(rm -rf)\n') // a marker naming no valid epic
  // A control character or a lone surrogate anywhere a string is drawn: the pane would be refused whole.
  child(fs, 'wt-g', 'AOS-7', snap({ epic: { key: 'AOS-7', title: 'bell\u0007' } }))
  child(fs, 'wt-h', 'AOS-8', snap({ state: 'waiting', blocked: 'esc \u001b[31m' }))
  child(fs, 'wt-i', 'AOS-9', snap({ agents: [{ ...RUN, stepNote: 'half \uD800' }] }))
  child(fs, 'wt-j', 'AOS-10', snap({ agents: [{ ...RUN, description: 'del \u007f' }] }))
  // A long but legitimate agent type stands: one cap per field, the writer's and the reader's.
  child(fs, 'wt-k', 'AOS-11', snap({ crew: [{ persona: `marvin:${'x'.repeat(100)}`, avatar: 'engineer' }], agents: [{ ...RUN, type: `marvin:${'x'.repeat(100)}` }] }))
  const { rows, dropped } = await readFleet(standIn(fs), ROOT)
  expect(rows.filter(r => r.snapshot !== null).map(r => r.epic)).toEqual(['AOS-11'])
  expect(dropped).toEqual([
    'wt-a (status file: fails the schema)',
    'wt-b (status file: fails the schema)',
    'wt-c (status file: fails the schema)',
    'wt-d (status file: too large)',
    'wt-e (status file: fails the schema)',
    'wt-f (marker: no valid epic)',
    'wt-g (status file: fails the schema)',
    'wt-h (status file: fails the schema)',
    'wt-i (status file: fails the schema)',
    'wt-j (status file: fails the schema)',
  ])
  expect(rows.find(r => r.epic === 'AOS-11')?.snapshot?.crew[0]?.persona).toHaveLength(107)
  // At the cap exactly it stands; tab, newline and a whole surrogate pair are fine.
  expect(checkSnapshot(snap({ blocked: 'x'.repeat(120) }))?.blocked).toHaveLength(120)
  expect(checkSnapshot(snap({ blocked: 'a\tb\nc 🦀' }))).not.toBeNull()
})

// Review Focus 5. fleet.md's successor starts in the same locked worktree while its
// predecessor stays open (only retitled): two writers, one git-dir, one file. Each runs
// the real writer: the predecessor yields for good once its successor has written, so the
// master's one row stays the successor's. Two worktrees naming one epic still make one
// row, the newer snapshot's, whichever is listed first.
test('fleet: successor replaces', async () => {
  const fs = new FakeFs()
  fs.put(`${WT}/wt-a/marvin-fleet`, 'role=child\nepic=AOS-5\n')
  let now = NOW
  const $ = standIn(fs, () => now)
  const old = newWriter(`${WT}/wt-a`, 'predecessor', NOW)
  const next = newWriter(`${WT}/wt-a`, 'successor', NOW + 30_000)
  const at = () => snap({ session_id: '', updated: now })
  const row = async () => (await readFleet(standIn(fs, now), ROOT)).rows.map(r => r.snapshot?.session_id)
  await writeSnapshotTo($, old, { ...at(), session_id: 'predecessor' })
  expect(await row()).toEqual(['predecessor'])
  now = NOW + 30_000 // the successor starts and writes
  await writeSnapshotTo($, next, { ...at(), session_id: 'successor' })
  expect(await row()).toEqual(['successor'])
  for (let beat = 1; beat <= 3; beat++) {
    now = NOW + 30_000 + beat * 60_000 // both heartbeats, the predecessor's first each time
    await writeSnapshotTo($, old, { ...at(), session_id: 'predecessor' })
    expect(await row()).toEqual(['successor'])
    await writeSnapshotTo($, next, { ...at(), session_id: 'successor' })
    expect(await row()).toEqual(['successor'])
  }
  expect(old.isYielded).toBe(true)
  expect(next.isYielded).toBe(false)
  // A file left by an earlier session (written before this writer started) is not a successor's.
  const fresh = newWriter(`${WT}/wt-a`, 'restart', now + 1)
  now += 2
  await writeSnapshotTo($, fresh, { ...at(), session_id: 'restart' })
  expect(await row()).toEqual(['restart'])

  for (const [first, second] of [
    [NOW - 5000, NOW],
    [NOW, NOW - 5000],
  ] as const) {
    const two = new FakeFs()
    child(two, 'wt-a', 'AOS-5', snap({ session_id: first > second ? 'newer' : 'older', updated: first }))
    child(two, 'wt-b', 'AOS-5', snap({ session_id: second > first ? 'newer' : 'older', updated: second }))
    child(two, 'wt-c', 'AOS-5', null)
    const { rows } = await readFleet(standIn(two), ROOT)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.snapshot?.session_id).toBe('newer')
  }
})

// marvin keeps `questions.list` shaped: the store holds `{ shape: 'list-1', value }`, as the
// engine returns it from `$.state.get`. The count reads through the wrapper; a value under
// another tag (a marvin that bumped its shape) is absent, so counts none rather than misread.
test('fleet: questions read through the shape', async () => {
  const fs = new FakeFs()
  child(fs, 'wt-a', 'AOS-1', snap({ epic: { key: 'AOS-1', title: 'First' } }))
  child(fs, 'wt-b', 'AOS-2', snap({ epic: { key: 'AOS-2', title: 'Second' } }))
  const row = (q: number, status: string, epic?: string) => ({ q, brief: `body ${q}`, status, ...(epic ? { epic } : {}), trusted: true })
  const list = { isMaster: true, rows: [row(1, 'open', 'AOS-1'), row(2, 'gate', 'AOS-1'), row(3, 'answered', 'AOS-1'), row(4, 'open', 'AOS-2'), row(5, 'open')] }
  const counts = async (read: unknown) => (await readFleet({ ...(standIn(fs) as object), state: { get: async () => read } } as never, ROOT)).rows.map(r => [r.epic, r.questions])
  expect(await counts(questionsRead(list))).toEqual([
    ['AOS-1', 2],
    ['AOS-2', 1],
  ])
  expect(await counts(questionsRead(list, 'list-2'))).toEqual([
    ['AOS-1', 0],
    ['AOS-2', 0],
  ])
  expect(await counts(questionsRead(undefined))).toEqual([
    ['AOS-1', 0],
    ['AOS-2', 0],
  ])
})

// ---------------------------------------------------------------------------
// Sub-session mode (`mode=sub`): the same rows, and the gate's RAM snapshot beside them.

test('reader: sub rows read like fleet rows', async () => {
  const fs = new FakeFs()
  child(fs, 'AOS-1-parser', 'AOS-1', snap({ epic: { key: 'AOS-1', title: 'First' } }), 'sub')
  child(fs, 'AOS-2-cli', 'AOS-2', snap({ epic: { key: 'AOS-2', title: 'Second' }, state: 'waiting', blocked: 'Pick one' }), 'sub')
  child(fs, 'AOS-3-docs', 'AOS-3', null, 'sub')
  const { rows, dropped } = await readFleet(standIn(fs), ROOT)
  expect(rows.map(r => [r.epic, r.snapshot?.epic?.title ?? null, r.stale])).toEqual([
    ['AOS-2', 'Second', false],
    ['AOS-1', 'First', false],
    ['AOS-3', null, false],
  ])
  expect(dropped).toEqual([])
})

test('resource: valid snapshot → ram per row', async () => {
  const fs = new FakeFs()
  child(fs, 'AOS-1-parser', 'AOS-1', snap(), 'sub')
  child(fs, 'AOS-2-cli', 'AOS-2', snap(), 'sub')
  child(fs, 'AOS-3-docs', 'AOS-3', snap(), 'sub')
  fs.put(RESOURCE, JSON.stringify(ramSnap()))
  const ram = await readResource(standIn(fs), ROOT)
  expect(ram).toMatchObject({ v: 1, floor_pct: 15, host: { free_pct: 40 }, vm: { free_pct: 50 }, queue: { waiters: 1 }, slots: 1 })
  const { rows } = await readFleet(standIn(fs), ROOT)
  // A row's worktree is the one whose owner starts with `<epic>-`: AOS-10's is not AOS-1's, `main` is no unit's.
  // Only this project's worktrees (the main checkout's basename, `repo`): `kit`'s AOS-1 and AOS-3 are another repo's.
  expect(projectOf(ROOT)).toBe('repo')
  expect(projectOf('/Users/me/Dev/agent-marvin-progress/')).toBe('agent-marvin-progress')
  expect(withRam(rows, ram, projectOf(ROOT)).map(r => [r.epic, r.ram ?? null])).toEqual([
    ['AOS-1', { mb: 812, pct: 4, over: false }],
    ['AOS-2', { mb: 2400, pct: 14, over: true }],
    ['AOS-3', null],
  ])
  // No snapshot: no row carries RAM.
  // The same owners under the other project: that project's readings, never mixed.
  expect(withRam(rows, ram, 'kit').map(r => [r.epic, r.ram?.mb ?? null])).toEqual([
    ['AOS-1', 5000],
    ['AOS-2', null],
    ['AOS-3', 700],
  ])
  // No project known, or no snapshot: no row carries RAM.
  expect(withRam(rows, ram, '').every(r => r.ram === undefined)).toBe(true)
  expect(withRam(rows, null, 'repo').every(r => r.ram === undefined)).toBe(true)
  // A Docker-less host: no VM, nothing measured, still a reading.
  fs.put(RESOURCE, JSON.stringify(ramSnap({ vm: null, queue: { holder: null, waiters: 0 }, stacks: [], worktrees: [] })))
  expect(await readResource(standIn(fs), ROOT)).toMatchObject({ vm: null, queue: { holder: null }, worktrees: [] })
  // A long command is clipped to the cap, never drawn whole.
  fs.put(RESOURCE, JSON.stringify(ramSnap({ queue: { holder: { project: 'repo', worktree: 'AOS-1-parser', cmd: 'npm test '.repeat(40), since: 1 }, waiters: 0 } })))
  expect((await readResource(standIn(fs), ROOT))?.queue.holder?.cmd.length).toBeLessThanOrEqual(120)
})

test('resource: link, oversize, wrong v, bad field → null', async () => {
  const at = async (fs: FakeFs) => readResource(standIn(fs), ROOT)
  const put = (v: unknown) => new FakeFs().put(RESOURCE, typeof v === 'string' ? v : JSON.stringify(v))
  expect(await at(new FakeFs())).toBeNull() // none written yet
  const linked = new FakeFs().put('/elsewhere/ram.json', JSON.stringify(ramSnap()))
  linked.links.set(RESOURCE, '/elsewhere/ram.json')
  expect(await at(linked)).toBeNull()
  expect(await at(put(JSON.stringify(ramSnap()) + ' '.repeat(64 * 1024)))).toBeNull()
  expect(await at(put(ramSnap({ v: 2 })))).toBeNull()
  expect(await at(put('{"v":1,'))).toBeNull()
  expect(await at(put([ramSnap()]))).toBeNull()
  const wt = (over: Record<string, unknown>) => ({ worktrees: [{ project: 'repo', owner: 'AOS-1-x', mb: 1, pct: 1, over: false, ...over }] })
  for (const bad of [
    { updated: -1 },
    { floor_pct: 'fifteen' },
    { run_max_pct: 101 },
    { host: { total_mb: 1, free_mb: 1 } },
    { host: { total_mb: 1, free_mb: 1, free_pct: 140 } },
    { vm: 'docker' },
    { queue: { holder: { project: 'repo', worktree: 'w', since: 1 }, waiters: 0 } },
    { queue: { holder: null, waiters: -1 } },
    { queue: { holder: { project: 'repo', worktree: 'w‮evil', cmd: 'x', since: 1 }, waiters: 0 } },
    { slots: 4 },
    { stacks: [1, 2, 3, 4].map(n => ({ project: 'p', owner: `o${n}`, since: 1 })) },
    { stacks: [{ project: 'p', owner: 'o' }] },
    { worktrees: 'none' },
    wt({ mb: '812' }),
    wt({ mb: Number.NaN }),
    wt({ over: 'yes' }),
    wt({ owner: 'bell\u0007' }),
    wt({ owner: 'x'.repeat(2000) }),
    { worktrees: Array.from({ length: 201 }, (_, i) => ({ project: 'p', owner: `o${i}`, mb: 1, pct: 1, over: false })) },
  ])
    expect(await at(put(ramSnap(bad)))).toBeNull()
})

test('gateLabel: the gate\'s lbl — 64 bytes of [A-Za-z0-9._-], else _, - when empty', () => {
  expect(gateLabel('My Project')).toBe('My_Project')
  expect(gateLabel('café')).toBe('caf__')
  expect(gateLabel('a'.repeat(70))).toBe('a'.repeat(64))
  expect(gateLabel('é'.repeat(40))).toBe('_'.repeat(64))
  expect(gateLabel('')).toBe('-')
  expect(gateLabel('plain-name_1.0')).toBe('plain-name_1.0')
})

test('withRam: a snapshot row the gate normalised matches the raw project name', () => {
  const rows = [{ epic: 'AOS-1', snapshot: null, stale: false, questions: 0 }] as never
  const row = { project: 'My_Project', owner: 'AOS-1-parser', mb: 900, pct: 5, over: false }
  const ram = { ...ramSnap(), worktrees: [row] } as never
  expect(withRam(rows, ram, projectOf('/x/My Project')).map(r => r.ram ?? null)).toEqual([{ mb: 900, pct: 5, over: false }])
  expect(withRam(rows, ram, 'MyProject').map(r => r.ram ?? null)).toEqual([null])
})
