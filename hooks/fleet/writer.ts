import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { AgentRun, MainLoop, Snapshot } from '../../types'
import { resolveAvatar } from '../avatar'
import { windowOf } from '../draw'
import { activeTask, clip, roundLabel, taskStates, totalOf } from '../flow'
import { totalLabel } from '../pricing'
import { MAIN_DEFAULT, PRICING_DEFAULT, currentRegistry, marvinSession, tierOfRun } from '../state'

export type { Snapshot } from '../../types'

// The fleet view's writer half (progress-panel.md; fleet.md's marker is the seam): every
// Marvin session writes `<its git-dir>/marvin-progress.json` beside the fleet marker, on
// each state change at most once per 2 s, plus a heartbeat every 60 s. Inside `.git`, the
// file is never committed, and git removes it with its worktree's admin folder. A master
// (reader.ts) reads its children's files; nothing here is ever shown to a model.

const flow = atom({ plugin: 'marvin-progress', key: 'flow' } as const, null)
const agents = atom({ plugin: 'marvin-progress', key: 'agents' } as const, [])
const pricing = atom({ plugin: 'marvin-progress', key: 'pricing' } as const, PRICING_DEFAULT)
const main = atom({ plugin: 'marvin-progress', key: 'main' } as const, MAIN_DEFAULT)

export const STATUS_FILE = 'marvin-progress.json'
export const MARKER = 'marvin-fleet'
export const CAP = 120
export const MAX_AGENTS = 30
export const THROTTLE_MS = 2000
export const HEARTBEAT_MS = 60_000
export const EPIC_KEY = /^[A-Za-z][A-Za-z0-9]*-[0-9]+$/

// The main-loop tools that put a question to the person (the session is blocked while they run).
const QUESTION_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode'])
// The tools whose call changes what the file says (the flow, a worker's steps, a dispatch).
const WATCHED = new Set(['mcp__marvin-progress__progress', 'mcp__marvin-progress__step', 'Agent'])

const cap = (s: string, max = CAP): string => clip(s, max)

// ---------------------------------------------------------------------------
// The marker and the git-dir.

export type Marker = { role: 'child' | 'master'; epic?: string }

/** fleet.md's marker: `role=child` + `epic=<KEY>`, or `role=master`; anything else is null. */
export function parseMarker(text: string): Marker | null {
  const kv = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([a-z]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m?.[1] && m[2] !== undefined && !kv.has(m[1])) kv.set(m[1], m[2])
  }
  const role = kv.get('role')
  if (role === 'master') return { role }
  if (role !== 'child') return null
  const epic = kv.get('epic') ?? ''
  return EPIC_KEY.test(epic) ? { role, epic } : { role }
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
// Module scope, set again by session.start on every (re)load.

let gitDir = ''
let sessionTag = 'session'
let sessionId = ''
let isWriter = false
let lastWrite = 0
let isPending = false
let queued: Snapshot | null = null

export const ownGitDir = (): string => gitDir

/** A run as the file carries it: known fields only, every string capped. */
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
    startedAt: a.startedAt,
    ...(a.endedAt !== undefined ? { endedAt: a.endedAt } : {}),
    contextTokens: a.contextTokens,
    contextMax: a.contextMax,
    tokens: a.tokens,
    costUsd: a.costUsd,
    steps: a.steps,
    round: a.round,
    ...(a.isRoundLocal ? { isRoundLocal: true } : {}),
    ...(l
      ? {
          link: {
            key: cap(l.key),
            persona: cap(l.persona),
            ...(l.rung ? { rung: cap(l.rung) } : {}),
            ...(l.attempt !== undefined ? { attempt: l.attempt } : {}),
            ...(l.slice ? { slice: cap(l.slice) } : {}),
          },
        }
      : {}),
    ...(a.gate !== undefined ? { gate: a.gate } : {}),
    ...(a.isUnlinked ? { isUnlinked: true } : {}),
    ...(a.verdict ? { verdict: a.verdict } : {}),
    ...(a.stepDone !== undefined ? { stepDone: a.stepDone } : {}),
    ...(a.stepTotal !== undefined ? { stepTotal: a.stepTotal } : {}),
    ...(a.stepNote ? { stepNote: cap(a.stepNote) } : {}),
  }
}

/** The session's snapshot now, from the mod's own state. */
export async function buildSnapshot($: EngineInterface): Promise<Snapshot> {
  const f = await read($, flow)
  const list = await read($, agents)
  const priced = await read($, pricing)
  const m = await read($, main)
  const marker = gitDir ? await readMarker($, gitDir) : null
  const act = activeTask(list, taskStates(list, f))
  const verdict = act ? list.filter(r => r.link?.key === act.key && r.verdict).at(-1)?.verdict : undefined
  const running = list.filter(a => a.status === 'running')
  const costed = list.filter(a => a.costUsd > 0)
  const key = marker?.role === 'child' ? (marker.epic ?? '') : ''
  const title = f?.epic ? cap(f.epic) : ''
  const total = f ? totalOf(f) : 0
  return {
    v: 1,
    session_id: cap(sessionId || sessionTag),
    updated: await $.clock.now(),
    ...(key || title ? { epic: { key, title } } : {}),
    tasks: { done: Math.min(f?.done ?? 0, total), total },
    ...(act ? { active: { key: cap(act.key), gate: act.gate, round: cap(roundLabel(act)), ...(verdict ? { verdict } : {}) } } : {}),
    crew: running.slice(-MAX_AGENTS).map(a => ({ persona: cap(a.type), avatar: resolveAvatar(a.type, tierOfRun(a), currentRegistry()).costume })),
    agents: list.slice(-MAX_AGENTS).map(capRun),
    ctx_pct: Math.max(0, Math.min(100, Math.round(m.ctxPct || 0))),
    est_cost_usd: costed.reduce((s, a) => s + a.costUsd, 0),
    rate_label: cap(totalLabel(costed.map(a => a.model), priced.rates, priced.label)),
    state: m.blocked ? 'waiting' : running.length > 0 || m.isBusy ? 'working' : 'idle',
    ...(m.blocked ? { blocked: cap(m.blocked) } : {}),
  }
}

// Temp file, then `mv -f` over the status file: a reader never sees half a file. `$.fs`
// has no rename, hence `$.process`. Where `$.process` is unavailable (it is CLI only) or the
// move fails, the file is written directly instead, which is NOT atomic: a reader that
// catches it mid-write drops it for that one poll (its JSON check fails), and the next
// write or heartbeat repairs it.
async function putAtomic($: EngineInterface, path: string, text: string): Promise<void> {
  const tmp = `${path}.tmp-${sessionTag}`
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

async function flush($: EngineInterface): Promise<void> {
  const s = queued
  queued = null
  if (s && gitDir) await putAtomic($, `${gitDir}/${STATUS_FILE}`, JSON.stringify(s))
}

/** Writes the snapshot: at once when 2 s have passed since the last write, else once the 2 s are up (the newest snapshot wins). */
export async function writeSnapshot($: EngineInterface, s: Snapshot): Promise<void> {
  if (!gitDir) return
  queued = s
  if (isPending) return
  isPending = true
  const at = await $.clock.now()
  const wait = lastWrite + THROTTLE_MS - at
  if (wait <= 0) {
    lastWrite = at
    isPending = false
    await flush($)
    return
  }
  $.clock.after(wait, () => {
    void (async () => {
      lastWrite = await $.clock.now()
      isPending = false
      await flush($)
    })()
  })
}

/** Something the file says may have changed: build the snapshot and write it, throttled. */
export async function changed($: EngineInterface): Promise<void> {
  if (!isWriter || !gitDir) return
  try {
    await writeSnapshot($, await buildSnapshot($))
  } catch {
    // A failed snapshot never fails the hook that noticed the change.
  }
}

/** At session start: a Marvin session finds its git-dir, writes its first snapshot and keeps a heartbeat. */
export async function startWriter($: EngineInterface): Promise<void> {
  gitDir = ''
  isPending = false
  queued = null
  lastWrite = 0
  isWriter = await marvinSession($)
  if (!isWriter) return
  try {
    sessionId = await $.session.id()
  } catch {
    sessionId = ''
  }
  sessionTag = (sessionId.replace(/[^A-Za-z0-9_-]/g, '') || 'session').slice(0, 64)
  gitDir = await gitDirOf($)
  if (!gitDir) return
  await changed($)
  $.clock.every(HEARTBEAT_MS, () => void changed($))
}

// Never throws: it runs around the tool calls themselves, whose results it must not replace.
async function setMain($: EngineInterface, patch: Partial<MainLoop>): Promise<void> {
  try {
    await update($, main, m => ({ ...m, ...patch }))
    await changed($)
  } catch {
    // Bookkeeping only.
  }
}

async function isPermissionBlocked($: EngineInterface): Promise<boolean> {
  try {
    return (await read($, main)).blockedBy === 'permission'
  } catch {
    return false
  }
}

// The header of the question being put: AskUserQuestion's first header, else its first
// line; plan approval for ExitPlanMode. Never the question's body or the plan.
function blockedLine(tool: string, e: Record<string, unknown>): string {
  if (tool === 'ExitPlanMode') return 'plan approval'
  const q = Array.isArray(e.questions) ? (e.questions[0] as Record<string, unknown> | undefined) : undefined
  const header = typeof q?.header === 'string' ? q.header.trim() : ''
  const first = typeof q?.question === 'string' ? (q.question.trim().split(/\r?\n/)[0] ?? '').trim() : ''
  return cap(header || first || 'question')
}

/** The writer's own hooks: registered first, so they are outermost and see the state the others left. */
export function registerWriter(on: On): void {
  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    if (e.agentId || !isWriter) {
      const out = await next(e)
      if (isWriter && WATCHED.has(tool)) void changed($)
      return out
    }
    if (QUESTION_TOOLS.has(tool)) {
      // Waiting for the person from before the dialog until it is answered.
      await setMain($, { blocked: blockedLine(tool, e as unknown as Record<string, unknown>), blockedBy: 'question' })
      try {
        return await next(e)
      } finally {
        await setMain($, { blocked: null, blockedBy: null })
      }
    }
    try {
      return await next(e)
    } finally {
      // A permission prompt (tool.check below) lasts until the call it asked about resolves.
      if (await isPermissionBlocked($)) await setMain($, { blocked: null, blockedBy: null })
      else if (WATCHED.has(tool)) void changed($)
    }
  })

  // A main-loop call whose check resolves `ask` is about to show a permission prompt. Only
  // noted: the verdict is never changed, and what `next` gave is what is returned.
  on('tool.check', async ($, e, next) => {
    const out = await next(e)
    try {
      if (isWriter && !e.agentId && e.tool_use_id && out?.decision === 'ask' && !QUESTION_TOOLS.has(e.tool)) {
        if (!(await read($, main)).blocked) await setMain($, { blocked: cap(`permission: ${e.tool}`), blockedBy: 'permission' })
      }
    } catch {
      // Bookkeeping only.
    }
    return out
  })
}

// The rest is called from register.tsx's own hooks (a module registers an event once
// without a matcher), each after its own state update.

/** A main-loop model request: its context fill, and that a turn is under way. */
export async function noteMainStep($: EngineInterface, model: string, u: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }): Promise<void> {
  if (!isWriter) return
  const used = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0)
  await setMain($, { ctxPct: Math.min(100, (used / windowOf(model)) * 100), isBusy: true })
}

/** The main loop's turn ended. */
export async function noteMainEnd($: EngineInterface): Promise<void> {
  if (isWriter) await setMain($, { isBusy: false })
}
