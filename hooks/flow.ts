import type { EngineInterface } from 'claude-code'
import type { Gate } from 'marvin'

import type { AgentRun, Flow, PlannedTask, TaskState } from '../types'
import { SESSION_LITERAL } from './kit-literals'

// The flow model: what the orchestrator reports through `progress` (milestone, epic, the
// planned tasks, which ones closed) and what the runs show (each task's gate, round and
// status, derived from the dispatches, never reported per gate).

export type ProgressInput = {
  milestone?: unknown
  epic?: unknown
  tasks?: unknown
  closed?: unknown
  finished?: unknown
}

// The tool's schema is advice to the model, not a check: what a call may ask the band and
// the panel to draw is bounded here.
export const MAX_TASKS = 200
const MAX_AFTER = 20
const MAX_TITLE = 120
const SIZES = ['xs', 's', 'm', 'l', 'xl'] as const
const KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/
const PERSONA = /^marvin:[a-z0-9-]{1,60}$/

export const clip = (s: string, max: number): string => (s.length > max ? s.slice(0, Math.max(1, max - 1)) + '…' : s)

const text = (v: unknown, max = MAX_TITLE): string | undefined => (typeof v === 'string' && v.trim() ? clip(v.trim(), max) : undefined)
const key = (v: unknown): string | undefined => (typeof v === 'string' && KEY.test(v.trim()) ? v.trim() : undefined)
const keys = (v: unknown, max: number): string[] => (Array.isArray(v) ? [...new Set(v.map(key).filter((k): k is string => !!k))].slice(0, max) : [])

const cleanTasks = (v: unknown): PlannedTask[] | undefined => {
  if (!Array.isArray(v)) return undefined
  const out: PlannedTask[] = []
  for (const raw of v) {
    if (out.length >= MAX_TASKS) break
    if (!raw || typeof raw !== 'object') continue
    const t = raw as Record<string, unknown>
    const k = key(t.key)
    const title = text(t.title)
    if (!k || !title || out.some(o => o.key === k)) continue
    const size = SIZES.find(s => s === t.size)
    const persona = typeof t.persona === 'string' && PERSONA.test(t.persona.trim()) ? t.persona.trim() : undefined
    out.push({ key: k, title, ...(size ? { size } : {}), ...(persona ? { persona } : {}), after: keys(t.after, MAX_AFTER) })
  }
  // `[]` clears the plan; a non-empty list with not one valid task is no list (keeps it).
  return v.length > 0 && out.length === 0 ? undefined : out
}

const blank = (): Flow => ({ tasks: [], closed: [], done: 0, isFinished: false })

/** A finished flow, or a different milestone or epic, starts over: no counters carried from an earlier one. */
export const isNewFlow = (prev: Flow | null, input: ProgressInput): boolean => {
  if (!prev || prev.isFinished) return true
  const milestone = text(input.milestone)
  const epic = text(input.epic)
  return (milestone !== undefined && milestone !== prev.milestone) || (epic !== undefined && epic !== prev.epic)
}

/** Fields left out keep their value; `closed` adds keys, each counted once. */
export function mergeFlow(prev: Flow | null, input: ProgressInput): Flow {
  const base = isNewFlow(prev, input) || !prev ? blank() : prev
  const milestone = text(input.milestone) ?? (base === prev ? prev.milestone : undefined)
  const epic = text(input.epic) ?? (base === prev ? prev.epic : undefined)
  const tasks = cleanTasks(input.tasks) ?? base.tasks
  const closed = [...new Set([...base.closed, ...keys(input.closed, MAX_TASKS)])].slice(0, MAX_TASKS)
  return {
    ...(milestone ? { milestone } : {}),
    ...(epic ? { epic } : {}),
    tasks,
    closed,
    done: closed.length,
    isFinished: input.finished === true,
  }
}

export const totalOf = (f: Flow): number => Math.max(f.tasks.length, f.done)

/** `3/7`, `Done`, or '' with nothing planned. */
export const flowLabel = (f: Flow | null, done = 'Done'): string => {
  if (!f) return ''
  if (f.isFinished) return done
  const total = totalOf(f)
  return total ? `${f.done}/${total}` : ''
}

export const ratio = (f: Flow | null): number => (!f ? 0 : f.isFinished ? 1 : totalOf(f) ? f.done / totalOf(f) : 0)

/** `Milestone · Epic`, either part left out when unknown. */
export const flowTitle = (f: Flow | null, parts: { milestone: boolean; epic: boolean } = { milestone: true, epic: true }): string =>
  [parts.milestone ? f?.milestone : undefined, parts.epic ? f?.epic : undefined].filter(Boolean).join(' · ')

// ---------------------------------------------------------------------------
// Marvin detection: the run-state hooks' own gate (marvin-runs-sync.sh --session-start).

export { SESSION_LITERAL }

/** A Marvin session: the repo root's `.marvin/agents/briefing.md` names the per-session run folder. */
export async function isMarvinSession($: EngineInterface): Promise<boolean> {
  try {
    let root = ''
    try {
      root = (await $.session.repo())?.root ?? ''
    } catch {
      root = ''
    }
    if (!root) root = await $.session.cwd()
    const read = await $.fs.read(`${root.replace(/\/+$/, '')}/.marvin/agents/briefing.md`)
    return typeof read === 'string' && read.includes(SESSION_LITERAL)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Which task a run works on. A Marvin worker names it in its own run path (`link.key`); a run
// whose brief carried no parseable path (unlinked, or a dispatch outside the run-state hooks)
// still names it where the orchestrator writes it, at the head of the dispatch description
// ("AOS-351 correction a8 final"). That key counts only when the plan or a close reported it.

const KEY_HEAD = /^[^A-Za-z0-9]*([A-Za-z][A-Za-z0-9_]*-[0-9]+)(?![A-Za-z0-9_-])/

/** The task keys a flow knows: the planned ones and those reported closed. */
export const knownKeys = (f: Flow | null): ReadonlySet<string> => new Set([...(f?.tasks.map(t => t.key) ?? []), ...(f?.closed ?? [])])

/** The task a run works on: its run path's key, else a known key heading its description; undefined for neither. */
export function runKey(a: Pick<AgentRun, 'link' | 'description'>, known: ReadonlySet<string>): string | undefined {
  if (a.link?.key) return a.link.key
  const m = KEY_HEAD.exec(a.description ?? '')
  return m?.[1] && known.has(m[1]) ? m[1] : undefined
}

/** A run's description with the task key it opens with taken off: what this run in particular does. */
export const runTitle = (a: Pick<AgentRun, 'description'>, key: string | undefined): string => {
  const d = (a.description ?? '').trim()
  if (!key) return d
  const m = KEY_HEAD.exec(d)
  return m?.[1] === key ? d.slice(m[0].length).replace(/^[\s:·\-–—]+/, '').trim() || d : d
}

// ---------------------------------------------------------------------------
// Task states, derived from the runs: approach A (the brief's own run path at spawn,
// the validator's VERDICT line at turn end). Nothing here reads a run file.

const keyRuns = (runs: readonly AgentRun[], k: string): AgentRun[] => runs.filter(r => r.link?.key === k)
const gated = (runs: readonly AgentRun[]): AgentRun[] => runs.filter(r => r.gate)
const isValidator = (g: Gate): boolean => g.startsWith('validate-')

// The current round: from the latest build run on (a FAIL's bounce opens a new one).
const currentRound = (runs: readonly AgentRun[]): AgentRun[] => {
  const g = gated(runs)
  let last = -1
  g.forEach((r, i) => {
    if (r.gate === 'build') last = i
  })
  return last >= 0 ? g.slice(last) : g
}

const roundOf = (runs: readonly AgentRun[]): Pick<TaskState, 'round' | 'rung' | 'attempt'> => {
  const g = gated(runs)
  const builds = g.filter(r => r.gate === 'build')
  const lastBuild = builds.at(-1)
  const attempt = g.at(-1)?.link?.attempt ?? lastBuild?.link?.attempt
  const rung = lastBuild?.link?.rung
  return { round: attempt ?? builds.length, ...(rung ? { rung } : {}), ...(attempt !== undefined ? { attempt } : {}) }
}

// What a finished run says about its gate; null = says nothing. A validator says something
// only through its verdict: an errored run, a missing or out-of-set verdict, says nothing, and
// the visual validator (advisory) can only pass.
const outcome = (r: AgentRun): 'passed' | 'failed' | 'running' | null => {
  if (r.status === 'running') return 'running'
  if (!r.gate || !isValidator(r.gate)) return r.status === 'failed' ? 'failed' : 'passed'
  if (r.status === 'failed') return null
  if (r.verdict === 'PASS') return 'passed'
  if (r.gate === 'validate-visual') return r.verdict === 'NOTES' ? 'passed' : null
  if (r.verdict === 'FAIL') return 'failed'
  return null
}

/** One state per issue key with a gated run or a closed report, in the order first seen. */
export function taskStates(runs: readonly AgentRun[], flow: Flow | null): TaskState[] {
  const order = [...new Set([...runs.filter(r => r.link && r.gate).map(r => r.link?.key ?? ''), ...(flow?.closed ?? [])])].filter(Boolean)
  return order.map(k => {
    const mine = keyRuns(runs, k)
    const g = gated(mine)
    const r = roundOf(mine)
    if (flow?.closed.includes(k)) return { key: k, gate: g.at(-1)?.gate ?? 'document', ...r, status: 'closed' }
    // The latest gated run decides; a verdict-less validator leaves the task where its spawn put it.
    const last = g.at(-1)
    const gate: Gate = last?.gate ?? 'build'
    const status = (last && outcome(last)) ?? 'running'
    // A parsed FAIL (completion or security only) bounces the task to build.
    if (status === 'failed' && isValidator(gate) && gate !== 'validate-visual') return { key: k, gate: 'build', ...r, status: 'failed' }
    return { key: k, gate, ...r, status }
  })
}

/** The task the band names: the newest running one, else the newest still open. */
export const activeTask = (runs: readonly AgentRun[], states: readonly TaskState[]): TaskState | undefined => {
  const byKey = new Map(states.map(s => [s.key, s]))
  const running = [...runs].reverse().find(r => r.status === 'running' && r.gate && r.link && byKey.get(r.link.key)?.status !== 'closed')
  if (running?.link) return byKey.get(running.link.key)
  const open = [...runs].reverse().find(r => r.gate && r.link && byKey.get(r.link.key)?.status !== 'closed')
  return open?.link ? byKey.get(open.link.key) : undefined
}

/** `r3` (the ledger's numbering, from the path) or `~2` (this session's build count). */
export const roundLabel = (s: Pick<TaskState, 'round' | 'attempt'>): string => (s.attempt !== undefined ? `r${s.attempt}` : s.round > 0 ? `~${s.round}` : '')

const MARK = { running: '●', passed: '✓', failed: '✗', unknown: '?', notes: '△', pending: '○' } as const
const SHORT: Record<Gate, string> = {
  build: 'build',
  'validate-completion': 'completion',
  'validate-security': 'security',
  'validate-visual': 'visual',
  document: 'document',
}

const markOf = (r: AgentRun | undefined): string => {
  if (!r) return MARK.pending
  if (r.status === 'running') return MARK.running
  if (r.gate && isValidator(r.gate)) {
    // The strip reads the task's outcome: an errored or verdict-less validator is `?`.
    const said = outcome(r)
    return said === 'failed' ? MARK.failed : said === null ? MARK.unknown : r.verdict === 'NOTES' ? MARK.notes : MARK.passed
  }
  return r.status === 'failed' ? MARK.failed : MARK.passed
}

export type StageMark = 'running' | 'passed' | 'failed' | 'unknown' | 'notes' | 'pending'
const MARK_OF: Record<string, StageMark> = { [MARK.running]: 'running', [MARK.passed]: 'passed', [MARK.failed]: 'failed', [MARK.unknown]: 'unknown', [MARK.notes]: 'notes', [MARK.pending]: 'pending' }

/** The gate pipeline over the current round, one stage a gate: its short name, glyph and mark. Visual only when it ran (advisory). */
export function gateStages(runs: readonly AgentRun[], k: string): { gate: Gate; short: string; glyph: string; mark: StageMark }[] {
  const mine = keyRuns(runs, k)
  const round = currentRound(mine)
  const stages: Gate[] = ['build', 'validate-completion', 'validate-security']
  if (mine.some(r => r.gate === 'validate-visual')) stages.push('validate-visual')
  stages.push('document')
  return stages.map(g => {
    const glyph = markOf(round.filter(r => r.gate === g).at(-1))
    return { gate: g, short: SHORT[g], glyph, mark: MARK_OF[glyph] ?? 'pending' }
  })
}

/** `build ✓ › completion ✓ › security ● › document ○`, over the current round; visual only when it ran (advisory). */
export function gateStrip(runs: readonly AgentRun[], k: string): string {
  return gateStages(runs, k).map(st => `${st.short} ${st.glyph}`).join(' › ')
}

/** `AOS-312 › validate-security r2`; a FAIL's bounce reads `AOS-312 › validate-completion ✗ › build`. */
export function taskLabel(runs: readonly AgentRun[], s: TaskState): string {
  const round = roundLabel(s)
  const at = round ? ` ${round}` : ''
  if (s.status === 'closed') return `${s.key} ✓`
  if (s.status === 'failed' && s.gate === 'build') {
    const failedAt = gated(keyRuns(runs, s.key)).at(-1)?.gate
    if (failedAt && isValidator(failedAt)) return `${s.key} › ${failedAt} ✗ › build`
  }
  return `${s.key} › ${s.gate}${at}${s.status === 'failed' ? ' ✗' : ''}`
}
