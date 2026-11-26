import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { AgentRun, FleetRow, Snapshot } from '../../types'
import { MOD_COSTUMES } from '../avatar'
import { QUESTIONS_SHAPE } from '../kit-literals'
import { GATES } from '../runpath'
import { ALL_VALUES } from '../verdict'
import { FLEET_DEFAULT, marvinSession, tr } from '../state'
import { CAP, EPIC_KEY, KEY_CAP, LABEL_CAP, MARKER, MAX_AGENTS, MAX_NUM, ROUND_CAP, STATUS_FILE, UNSAFE, cap, ownGitDir, parseMarker, readMarker } from './writer'

export type { FleetRow } from '../../types'

// The fleet view's reader half: a session whose own git-dir marker says `role=master`
// lists `<repo root>/.git/worktrees/*/` every 5 s and reads, for each admin folder whose
// marker says `role=child` with a valid epic, the status file beside it. Everything read
// is a child's data: checked against the schema and its caps, drawn by the pane as data,
// never handed to the master's model (no tool result, no prompt, no context).

const fleet = atom({ plugin: 'marvin-progress', key: 'fleet' } as const, FLEET_DEFAULT)
// marvin keeps its questions list SHAPED (`{ shape, value }` in the store): read through an
// atom naming the same tag, which unwraps it; a raw `$.state.get` would see the wrapper. A
// stored value under another tag reads as the initial (no questions). `marvin.personas`, by
// contrast, is declared plain (no Shaped<>) and is read raw in registry.ts.
const questionsList = atom({ plugin: 'marvin', key: 'questions.list' } as const, { isMaster: false, rows: [] }, { shape: QUESTIONS_SHAPE })

export const POLL_MS = 5000
export const STALE_MS = 180_000
export const FLEET_PANE = 'marvin-fleet'
const MAX_FILE = 256 * 1024

// ---------------------------------------------------------------------------
// The schema, checked strictly: a field past its cap, of the wrong kind or out of its
// closed list drops the whole file (never truncated into something it did not say).

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
// A control character or a lone surrogate would get the whole pane's drawing refused: the file is dropped.
const str = (v: unknown, max = CAP): v is string => typeof v === 'string' && v.length <= max && !UNSAFE.test(v)
const optStr = (v: unknown, max = CAP): boolean => v === undefined || str(v, max)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_NUM
const optNum = (v: unknown): boolean => v === undefined || num(v)
const optTrue = (v: unknown): boolean => v === undefined || typeof v === 'boolean'
const VERDICTS: readonly string[] = [...ALL_VALUES, '?']
const STATES = ['working', 'idle', 'waiting'] as const
const isGate = (v: unknown): boolean => v === null || GATES.includes(v as never)

function checkRun(v: unknown): AgentRun | null {
  if (!isObj(v)) return null
  const okStr = str(v.id) && optStr(v.agentId) && str(v.type) && str(v.description) && str(v.model) && optStr(v.effort) && optStr(v.stepNote)
  const okNum = [v.startedAt, v.contextTokens, v.contextMax, v.tokens, v.costUsd, v.steps, v.round].every(num) && [v.endedAt, v.stepDone, v.stepTotal].every(optNum)
  const okEnum = ['running', 'done', 'failed'].includes(v.status as string) && (v.gate === undefined || isGate(v.gate)) && (v.verdict === undefined || VERDICTS.includes(v.verdict as string))
  const l = v.link
  const okLink = l === undefined || (isObj(l) && str(l.key, KEY_CAP) && str(l.persona) && optStr(l.rung) && optNum(l.attempt) && optStr(l.slice))
  if (!(okStr && okNum && okEnum && okLink && optTrue(v.isRoundLocal) && optTrue(v.isUnlinked))) return null
  return v as unknown as AgentRun
}

/** A parsed status file as a Snapshot, or null when anything in it fails the schema or a cap. */
export function checkSnapshot(raw: unknown): Snapshot | null {
  const s = raw
  if (!isObj(s) || s.v !== 1 || !str(s.session_id) || !num(s.updated) || !optNum(s.started)) return null
  const e = s.epic
  if (e !== undefined && !(isObj(e) && str(e.key, KEY_CAP) && (e.key === '' || EPIC_KEY.test(e.key)) && str(e.title))) return null
  const t = s.tasks
  if (!(isObj(t) && num(t.done) && num(t.total) && t.done <= 100_000 && t.total <= 100_000)) return null
  const a = s.active
  if (a !== undefined && !(isObj(a) && str(a.key, KEY_CAP) && isGate(a.gate) && str(a.round, ROUND_CAP) && (a.verdict === undefined || VERDICTS.includes(a.verdict as string)))) return null
  if (!Array.isArray(s.crew) || s.crew.length > MAX_AGENTS) return null
  if (!s.crew.every(c => isObj(c) && str(c.persona) && MOD_COSTUMES.includes(c.avatar as string))) return null
  if (!Array.isArray(s.agents) || s.agents.length > MAX_AGENTS || !s.agents.every(r => checkRun(r) !== null)) return null
  if (!(num(s.ctx_pct) && s.ctx_pct <= 100 && num(s.est_cost_usd) && str(s.rate_label, LABEL_CAP))) return null
  if (!STATES.includes(s.state as never) || !optStr(s.blocked)) return null
  return s as unknown as Snapshot
}

// ---------------------------------------------------------------------------
// The guarded read: the path's real location must sit under the worktrees folder (itself
// resolved), the path itself must not be a symbolic link, and the file must be small.

type Got = { text?: string; why?: string }

async function readGuarded($: EngineInterface, base: string, path: string): Promise<Got | null> {
  let st
  try {
    st = await $.fs.stat(path, { resolve: true })
  } catch {
    return null // not there
  }
  if (st.isLink) return { why: 'symbolic link' }
  if (st.kind !== 'file') return { why: 'not a file' }
  if (!st.realPath || !st.realPath.startsWith(`${base}/`)) return { why: 'outside .git/worktrees' }
  if (st.size > MAX_FILE) return { why: 'too large' }
  try {
    const text = await $.fs.read(st.realPath)
    return typeof text === 'string' ? { text } : { why: 'unreadable' }
  } catch {
    return { why: 'unreadable' }
  }
}

// Open and gate questions per epic, from marvin's questions state (its master view lists
// every worktree's); never their bodies. Nothing published counts none. Each row is another
// plugin's data: checked before it is counted.
async function openQuestions($: EngineInterface): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  try {
    const list: unknown = await read($, questionsList)
    const rows = isObj(list) && Array.isArray(list.rows) ? (list.rows as unknown[]) : []
    for (const r of rows) {
      if (!isObj(r) || typeof r.epic !== 'string' || (r.status !== 'open' && r.status !== 'gate')) continue
      out.set(r.epic, (out.get(r.epic) ?? 0) + 1)
    }
  } catch {
    // marvin's module did not load: no counts.
  }
  return out
}

/** A child blocked on its person, its file fresh. */
export const isWaiting = (r: FleetRow): boolean => !r.stale && r.snapshot?.state === 'waiting'

/** Waiting children first, then by epic key. */
export const sortRows = (rows: readonly FleetRow[]): FleetRow[] =>
  [...rows].sort((a, b) => Number(isWaiting(b)) - Number(isWaiting(a)) || a.epic.localeCompare(b.epic, 'en', { numeric: true }))

export const waitingCount = (rows: readonly FleetRow[]): number => rows.filter(isWaiting).length

// Of two rows for one epic (a handed-off predecessor's file and its successor's, or two
// worktrees naming one epic) the newer snapshot stands; a row with data beats one without.
const newer = (a: FleetRow, b: FleetRow): FleetRow => ((b.snapshot?.updated ?? -1) > (a.snapshot?.updated ?? -1) ? b : a)

/** Every child of the master at `root`, one row per epic; `dropped` names each folder a guard refused. */
export async function readFleet($: EngineInterface, root: string): Promise<{ rows: FleetRow[]; dropped: string[] }> {
  const dropped: string[] = []
  const byEpic = new Map<string, FleetRow>()
  const top = await $.fs.stat(`${root.replace(/\/+$/, '')}/.git/worktrees`, { resolve: true }).catch(() => undefined)
  const base = top?.kind === 'dir' && !top.isLink ? top.realPath?.replace(/\/+$/, '') : undefined
  if (!base) return { rows: [], dropped }
  const entries = await $.fs.list(base).catch(() => [])
  const now = await $.clock.now()
  const questions = await openQuestions($)
  const drop = (name: string, why: string) => dropped.push(`${cap(name, LABEL_CAP)} (${why})`) // a folder name is drawn too: made safe
  for (const ent of entries) {
    if (ent.isLink) {
      drop(ent.name, 'symbolic link')
      continue
    }
    if (ent.kind !== 'dir') continue
    const dir = `${base}/${ent.name}`
    const mark = await readGuarded($, base, `${dir}/${MARKER}`)
    if (!mark) continue
    if (mark.why || mark.text === undefined) {
      drop(ent.name, `marker: ${mark.why ?? 'unreadable'}`)
      continue
    }
    const marker = parseMarker(mark.text)
    if (marker?.role !== 'child') continue
    if (!marker.epic) {
      drop(ent.name, 'marker: no valid epic')
      continue
    }
    let snapshot: Snapshot | null = null
    const file = await readGuarded($, base, `${dir}/${STATUS_FILE}`)
    if (file?.why) drop(ent.name, `status file: ${file.why}`)
    else if (file?.text !== undefined) {
      try {
        snapshot = checkSnapshot(JSON.parse(file.text))
      } catch {
        snapshot = null
      }
      if (!snapshot) drop(ent.name, 'status file: fails the schema')
    }
    const row: FleetRow = { epic: marker.epic, snapshot, stale: !!snapshot && now - snapshot.updated > STALE_MS, questions: questions.get(marker.epic) ?? 0 }
    const had = byEpic.get(row.epic)
    byEpic.set(row.epic, had ? newer(had, row) : row)
  }
  return { rows: sortRows([...byEpic.values()]), dropped: [...new Set(dropped)] }
}

// ---------------------------------------------------------------------------
// The poll: every Marvin session checks its own marker (an orchestrator writes `role=master`
// mid-session, fleet.md step 2); a master reads its children and opens the pane once.

let isAutoOpened = false

async function poll($: EngineInterface): Promise<void> {
  try {
    const dir = ownGitDir()
    const isMaster = !!dir && (await readMarker($, dir))?.role === 'master'
    if (!isMaster) {
      if ((await read($, fleet)).isMaster) await update($, fleet, f => ({ ...f, isMaster: false, rows: [], dropped: [] }))
      return
    }
    let root = ''
    try {
      root = (await $.session.repo())?.root ?? ''
    } catch {
      root = ''
    }
    const got = root ? await readFleet($, root) : { rows: [], dropped: [] }
    await update($, fleet, f => ({ ...f, isMaster: true, rows: got.rows, dropped: got.dropped }))
    if (!isAutoOpened) {
      isAutoOpened = true
      void $.ui.open({ id: FLEET_PANE, title: tr().fleet.pane }).then(undefined, () => undefined)
    }
  } catch {
    // A failed poll keeps the last view; the next one tries again.
  }
}

/** At session start, after the writer found the git-dir: the first poll, then every 5 s. */
export async function startReader($: EngineInterface): Promise<void> {
  isAutoOpened = false
  if (!(await marvinSession($)) || !ownGitDir()) return
  await poll($)
  $.clock.every(POLL_MS, () => void poll($))
}
