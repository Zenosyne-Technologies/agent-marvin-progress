import { atom, read } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { AgentRun, Snapshot } from '../../types'
import { resolveAvatar } from '../avatar'
import { activeTask, clip, roundLabel, taskStates, totalOf } from '../flow'
import { totalLabel } from '../pricing'
import { MAIN_DEFAULT, PRICING_DEFAULT, currentRegistry, marvinSession, tierOfRun } from '../state'

export type { Snapshot } from '../../types'

// The fleet view's writer half (progress-panel.md; fleet.md's marker is the seam): every
// Marvin session writes `<its git-dir>/marvin-progress.json` beside the fleet marker, on
// each state change at most once per 2 s, plus a heartbeat every 60 s. Inside `.git`, the
// file is never committed, and git removes it with its worktree's admin folder. A master
// (reader.ts) reads its children's files; nothing here is ever shown to a model. The main
// loop's own facts (context fill, a blocking prompt) are kept by mainloop.ts.

const flow = atom({ plugin: 'marvin-progress', key: 'flow' } as const, null)
const agents = atom({ plugin: 'marvin-progress', key: 'agents' } as const, [])
const pricing = atom({ plugin: 'marvin-progress', key: 'pricing' } as const, PRICING_DEFAULT)
const main = atom({ plugin: 'marvin-progress', key: 'main' } as const, MAIN_DEFAULT)

export const STATUS_FILE = 'marvin-progress.json'
export const MARKER = 'marvin-fleet'
/** One cap per field, shared by the writer (which clips to it) and the reader (which drops a file past it). */
export const CAP = 120
export const KEY_CAP = 40
export const ROUND_CAP = 16
export const LABEL_CAP = 60
export const MAX_AGENTS = 30
export const THROTTLE_MS = 2000
export const HEARTBEAT_MS = 60_000
export const EPIC_KEY = /^[A-Za-z][A-Za-z0-9]*-[0-9]+$/
/** The largest number the reader accepts; the writer clamps every number into 0..MAX_NUM. */
export const MAX_NUM = 1e15
const nonNeg = (v: number): number => (Number.isFinite(v) ? Math.min(Math.max(v, 0), MAX_NUM) : 0)

// C0 controls but tab and newline, DEL, C1 controls, and lone surrogates (a drawn string
// holding one is refused, and with it the whole tree), plus the bidi embeddings, overrides and
// isolates (U+202A-U+202E, U+2066-U+2069), which would reorder the rest of a row: the writer
// strips them all and the reader drops a file with any (one regex, shared).
export const UNSAFE =
  /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
const UNSAFE_ALL = new RegExp(UNSAFE.source, 'g')

/** Safe and within `max` UTF-16 units: clipped, never splitting a surrogate pair. */
export const cap = (s: string, max = CAP): string => clip(s.replace(UNSAFE_ALL, ''), max).replace(UNSAFE_ALL, '')

// ---------------------------------------------------------------------------
// The marker and the git-dir.

/** The marker's modes, as marvin's contract lists them (`MARKER_MODES`; kit-contract.test.ts holds them equal). */
export const MOD_MODES = ['fleet', 'sub'] as const
export type Mode = (typeof MOD_MODES)[number]

export type Marker = { role: 'child' | 'master'; epic?: string; mode: Mode }

/**
 * fleet.md's marker: `role=child` + `epic=<KEY>`, or `role=master`; anything else is null.
 * Its `mode` is `sub` only for an exact `mode=sub` line (no spaces, no other case: the kit's
 * `grep -qx`), and `fleet` for no mode line or any other.
 */
export function parseMarker(text: string): Marker | null {
  const kv = new Map<string, string>()
  const lines = text.split(/\r?\n/)
  for (const line of lines) {
    const m = /^\s*([a-z]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m?.[1] && m[2] !== undefined && !kv.has(m[1])) kv.set(m[1], m[2])
  }
  const mode: Mode = lines.includes('mode=sub') ? 'sub' : 'fleet'
  const role = kv.get('role')
  if (role === 'master') return { role, mode }
  if (role !== 'child') return null
  const epic = kv.get('epic') ?? ''
  return EPIC_KEY.test(epic) && epic.length <= KEY_CAP ? { role, epic, mode } : { role, mode }
}

const trimDir = (p: string): string => (p.length > 1 ? p.replace(/[\\/]+$/, '') : p)
const isAbsolute = (p: string): boolean => /^([A-Za-z]:)?[\\/]/.test(p)

// `gitdir: ../x` is relative to the folder holding the `.git` file: joined and folded.
const joinPath = (dir: string, rel: string): string => {
  const out: string[] = []
  for (const part of `${dir}/${rel}`.split('/')) {
    if (part === '..') out.pop()
    else if (part && part !== '.') out.push(part)
  }
  return '/' + out.join('/')
}

/**
 * The session's own git-dir, from its working directory: the `.git` file's `gitdir:` (a
 * worktree), else the `.git` folder (the main checkout), else `git rev-parse`. Never
 * `repo().root`, which is the main working tree even in a worktree. '' when none.
 */
export async function gitDirOf($: EngineInterface): Promise<string> {
  let cwd = ''
  try {
    cwd = trimDir(await $.session.cwd())
    const dotgit = `${cwd}/.git`
    const st = await $.fs.stat(dotgit)
    if (st.kind === 'dir') return dotgit
    if (st.kind === 'file') {
      const text = await $.fs.read(dotgit)
      const m = typeof text === 'string' ? /^gitdir:\s*(.+?)\s*$/m.exec(text) : null
      if (m?.[1]) return trimDir(isAbsolute(m[1]) ? m[1] : joinPath(cwd, m[1]))
    }
  } catch {
    // No `.git` here (a subfolder of the checkout): ask git.
  }
  try {
    const r = await $.process.run(['git', 'rev-parse', '--absolute-git-dir'], { ...(cwd ? { cwd } : {}), timeoutMs: 5000 })
    const out = r.stdout.trim()
    if (r.exitCode === 0 && isAbsolute(out)) return trimDir(out)
  } catch {
    // `$.process` unavailable (CLI only) or git missing: no file is written.
  }
  return ''
}

/** The marker in a git-dir, or null when there is none or it says nothing this mod reads. */
export async function readMarker($: EngineInterface, dir: string): Promise<Marker | null> {
  try {
    const text = await $.fs.read(`${dir}/${MARKER}`)
    return typeof text === 'string' ? parseMarker(text) : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// One writer's state. The session's own is `self`, set again by session.start on every
// (re)load; the functions take it explicitly, so two writers sharing one git-dir (a
// handed-off predecessor and its successor) can be exercised side by side.

export type Writer = {
  gitDir: string
  sessionId: string
  /** The session id as a file-name tag (the temp file's suffix). */
  tag: string
  /**
   * When this session FIRST started (kept in `$.store` across reloads, respawns and resumes
   * of one session id) and written as the snapshot's `started`: a file whose other session
   * started later is its successor's.
   */
  startedAt: number
  lastWrite: number
  isPending: boolean
  queued: Snapshot | null
  /** A successor took the file over: this writer never writes again. */
  isYielded: boolean
}

export const newWriter = (gitDir = '', sessionId = '', startedAt = 0): Writer => ({
  gitDir,
  sessionId,
  tag: (sessionId.replace(/[^A-Za-z0-9_-]/g, '') || 'session').slice(0, 64),
  startedAt,
  lastWrite: 0,
  isPending: false,
  queued: null,
  isYielded: false,
})

const self: Writer = newWriter()
let isWriter = false

export const ownGitDir = (): string => self.gitDir
/** Whether this session writes a status file (a Marvin session that found its git-dir and was not succeeded). */
export const isWriting = (): boolean => isWriter && !!self.gitDir && !self.isYielded

/** A run as the file carries it: known fields only, every string capped, every number in 0..MAX_NUM. */
export function capRun(a: AgentRun): AgentRun {
  const l = a.link
  return {
    id: cap(a.id),
    ...(a.agentId ? { agentId: cap(a.agentId) } : {}),
    type: cap(a.type),
    description: cap(a.description),
    model: cap(a.model),
    ...(a.effort ? { effort: cap(a.effort) } : {}),
    status: a.status,
    startedAt: nonNeg(a.startedAt),
    ...(a.endedAt !== undefined ? { endedAt: nonNeg(a.endedAt) } : {}),
    contextTokens: nonNeg(a.contextTokens),
    contextMax: nonNeg(a.contextMax),
    tokens: nonNeg(a.tokens),
    costUsd: nonNeg(a.costUsd),
    steps: nonNeg(a.steps),
    round: nonNeg(a.round),
    ...(a.isRoundLocal ? { isRoundLocal: true } : {}),
    ...(l
      ? {
          link: {
            key: cap(l.key, KEY_CAP),
            persona: cap(l.persona),
            ...(l.rung ? { rung: cap(l.rung) } : {}),
            ...(l.attempt !== undefined ? { attempt: nonNeg(l.attempt) } : {}),
            ...(l.slice ? { slice: cap(l.slice) } : {}),
          },
        }
      : {}),
    ...(a.gate !== undefined ? { gate: a.gate } : {}),
    ...(a.isUnlinked ? { isUnlinked: true } : {}),
    ...(a.verdict ? { verdict: a.verdict } : {}),
    ...(a.stepDone !== undefined ? { stepDone: nonNeg(a.stepDone) } : {}),
    ...(a.stepTotal !== undefined ? { stepTotal: nonNeg(a.stepTotal) } : {}),
    ...(typeof a.stepNote === 'string' && a.stepNote ? { stepNote: cap(a.stepNote) } : {}),
  }
}

/** The session's snapshot now, from the mod's own state. */
export async function buildSnapshot($: EngineInterface): Promise<Snapshot> {
  const f = await read($, flow)
  const list = await read($, agents)
  const priced = await read($, pricing)
  const m = await read($, main)
  const marker = self.gitDir ? await readMarker($, self.gitDir) : null
  const act = activeTask(list, taskStates(list, f))
  const verdict = act ? list.filter(r => r.link?.key === act.key && r.verdict).at(-1)?.verdict : undefined
  const running = list.filter(a => a.status === 'running')
  const costed = list.filter(a => a.costUsd > 0)
  const key = marker?.role === 'child' ? (marker.epic ?? '') : '' // parseMarker bounds it to KEY_CAP
  const title = f?.epic ? cap(f.epic) : ''
  const total = f ? totalOf(f) : 0
  return {
    v: 1,
    session_id: mineOf(self),
    updated: await $.clock.now(),
    started: self.startedAt,
    ...(key || title ? { epic: { key, title } } : {}),
    tasks: { done: Math.min(nonNeg(f?.done ?? 0), nonNeg(total)), total: nonNeg(total) },
    ...(act ? { active: { key: cap(act.key, KEY_CAP), gate: act.gate, round: cap(roundLabel(act), ROUND_CAP), ...(verdict ? { verdict } : {}) } } : {}),
    crew: running.slice(-MAX_AGENTS).map(a => ({ persona: cap(a.type), avatar: resolveAvatar(a.type, tierOfRun(a), currentRegistry()).costume })),
    agents: list.slice(-MAX_AGENTS).map(capRun),
    ctx_pct: Math.max(0, Math.min(100, Math.round(m.ctxPct || 0))),
    est_cost_usd: nonNeg(costed.reduce((s, a) => s + a.costUsd, 0)),
    rate_label: cap(totalLabel(costed.map(a => a.model), priced.rates, priced.label), LABEL_CAP),
    state: m.blocked ? 'waiting' : running.length > 0 || m.isBusy ? 'working' : 'idle',
    ...(m.blocked ? { blocked: cap(m.blocked) } : {}),
  }
}

// Temp file, then `mv -f` over the status file: a reader never sees half a file. `$.fs`
// has no rename, hence `$.process`. Where `$.process` is unavailable (it is CLI only) or the
// move fails, the file is written directly instead, which is NOT atomic: a reader that
// catches it mid-write drops it for that one poll (its JSON check fails), and the next
// write or heartbeat repairs it.
async function putAtomic($: EngineInterface, w: Writer, path: string, text: string): Promise<void> {
  const tmp = `${path}.tmp-${w.tag}`
  try {
    await $.fs.write(tmp, text)
    const moved = await $.process.run(['mv', '-f', tmp, path], { timeoutMs: 5000 })
    if (moved.exitCode === 0) return
  } catch {
    // Fall through to the direct write.
  }
  try {
    await $.fs.write(path, text)
  } catch {
    // An unwritable git-dir: the session runs on without a status file.
  }
}

// fleet.md's successor starts in the same worktree while its predecessor stays open (only
// retitled), so both would write the one file and the master's row would flip between
// them. Before each write the file is read: written by another session that FIRST started
// after this one (its `started`, ties broken by session id), it is a successor's, and this
// writer yields for good. Both sides keep their first start across reloads, so the order
// in which they (re)start or write never changes who keeps the row.
export const isSuccessorOf = (on: { session_id?: unknown; started?: unknown }, mine: string, myStart: number): boolean =>
  typeof on.session_id === 'string' &&
  on.session_id !== mine &&
  typeof on.started === 'number' &&
  Number.isFinite(on.started) &&
  (on.started > myStart || (on.started === myStart && on.session_id > mine))

const mineOf = (w: Writer): string => cap(w.sessionId || w.tag)

async function isSucceeded($: EngineInterface, w: Writer, path: string): Promise<boolean> {
  try {
    const text = await $.fs.read(path)
    const on = typeof text === 'string' ? (JSON.parse(text) as unknown) : null
    return typeof on === 'object' && on !== null && isSuccessorOf(on, mineOf(w), w.startedAt)
  } catch {
    return false // no file yet, or one this writer cannot read: write it
  }
}

async function flushTo($: EngineInterface, w: Writer): Promise<void> {
  const s = w.queued
  w.queued = null
  if (!s || !w.gitDir || w.isYielded) return
  const path = `${w.gitDir}/${STATUS_FILE}`
  if (await isSucceeded($, w, path)) {
    w.isYielded = true
    return
  }
  // The writer owns `started`: its first start, whatever the snapshot was built with.
  await putAtomic($, w, path, JSON.stringify({ ...s, started: nonNeg(w.startedAt) }))
}

/** Writes `s` for writer `w`: at once when 2 s have passed since its last write, else once they are up (the newest snapshot wins). */
export async function writeSnapshotTo($: EngineInterface, w: Writer, s: Snapshot): Promise<void> {
  if (!w.gitDir || w.isYielded) return
  w.queued = s
  if (w.isPending) return
  w.isPending = true
  const at = await $.clock.now()
  const wait = w.lastWrite + THROTTLE_MS - at
  if (wait <= 0) {
    w.lastWrite = at
    w.isPending = false
    await flushTo($, w)
    return
  }
  $.clock.after(wait, () => {
    void (async () => {
      w.lastWrite = await $.clock.now()
      w.isPending = false
      await flushTo($, w)
    })().catch(() => {
      // Unloaded, or the clock refused: the next change writes again.
      w.isPending = false
    })
  })
}

/** This session's write: throttled, atomic, and never over a successor's file. */
export async function writeSnapshot($: EngineInterface, s: Snapshot): Promise<void> {
  await writeSnapshotTo($, self, s)
}

/** Something the file says may have changed: build the snapshot and write it, throttled. */
export async function changed($: EngineInterface): Promise<void> {
  if (!isWriting()) return
  try {
    await writeSnapshot($, await buildSnapshot($))
  } catch {
    // A failed snapshot never fails the hook that noticed the change.
  }
}

// The session's first start, per session id, in `$.store` (which outlives a reload and the
// process): a reload, a respawn or a resume of the same session keeps it, so a restarted
// predecessor never looks newer than the successor that started after it. The newest 32
// sessions' starts are kept; a session with no id is not kept (it would share one key).
const STARTED_PREFIX = 'fleet.started:'
const STARTED_KEEP = 32

export async function firstStart($: EngineInterface, tag: string, now: number): Promise<number> {
  if (!tag) return now
  const key = STARTED_PREFIX + tag
  try {
    const had = await $.store.get(key)
    if (typeof had === 'number' && Number.isFinite(had) && had > 0 && had <= now) return had
    await $.store.set(key, now)
    const keys = (await $.store.keys()).filter(k => k.startsWith(STARTED_PREFIX) && k !== key)
    for (const old of keys.slice(0, Math.max(0, keys.length - (STARTED_KEEP - 1)))) await $.store.delete(old)
  } catch {
    // No store: this load's start stands.
  }
  return now
}

/** At session start: a Marvin session finds its git-dir, writes its first snapshot and keeps a heartbeat. */
export async function startWriter($: EngineInterface): Promise<void> {
  Object.assign(self, newWriter())
  isWriter = await marvinSession($)
  if (!isWriter) return
  let id = ''
  try {
    id = await $.session.id()
  } catch {
    id = ''
  }
  const tag = newWriter('', id).tag
  Object.assign(self, newWriter(await gitDirOf($), id, await firstStart($, id ? tag : '', await $.clock.now())))
  if (!self.gitDir) return
  await changed($)
  $.clock.every(HEARTBEAT_MS, () => void changed($))
}
