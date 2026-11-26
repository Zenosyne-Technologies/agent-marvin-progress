import { expect, test } from 'claude-code/testing'

import { STALE_MS, checkSnapshot, readFleet } from './reader'
import { FakeFs, NOW, ROOT, WT, child, snap, standIn } from './test-world'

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
  const { rows, dropped } = await readFleet(standIn(fs), ROOT)
  expect(rows.every(r => r.snapshot === null)).toBe(true)
  expect(dropped).toEqual([
    'wt-a (status file: fails the schema)',
    'wt-b (status file: fails the schema)',
    'wt-c (status file: fails the schema)',
    'wt-d (status file: too large)',
    'wt-e (status file: fails the schema)',
    'wt-f (marker: no valid epic)',
  ])
  // At the cap exactly it stands.
  expect(checkSnapshot(snap({ blocked: 'x'.repeat(120) }))?.blocked).toHaveLength(120)
})

// Review Focus 5: a successor overwrites its predecessor's file in the same worktree; two
// worktrees naming one epic still make one row, the newer snapshot's, whichever is listed first.
test('fleet: successor replaces', async () => {
  for (const [first, second] of [
    [NOW - 5000, NOW],
    [NOW, NOW - 5000],
  ] as const) {
    const fs = new FakeFs()
    child(fs, 'wt-a', 'AOS-5', snap({ session_id: first > second ? 'newer' : 'older', updated: first }))
    child(fs, 'wt-b', 'AOS-5', snap({ session_id: second > first ? 'newer' : 'older', updated: second }))
    child(fs, 'wt-c', 'AOS-5', null)
    const { rows } = await readFleet(standIn(fs), ROOT)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.snapshot?.session_id).toBe('newer')
  }
  // The same worktree: the successor's write is the file, so its session is the row's.
  const fs = new FakeFs()
  child(fs, 'wt-a', 'AOS-5', snap({ session_id: 'predecessor' }))
  child(fs, 'wt-a', 'AOS-5', snap({ session_id: 'successor', updated: NOW + 1 }))
  expect((await readFleet(standIn(fs), ROOT)).rows.map(r => r.snapshot?.session_id)).toEqual(['successor'])
})
