import type { Gate, MarvinPersonas } from 'marvin'

import type { RunLink } from '../types'
import { GATE_OF, PERSONAS, RUNGS } from './kit-contract'

// A run's own write path (briefing.md item 11 owns the layout):
//   .marvin/runs/<session>/<KEY|adhoc>/<UTC ts>-<persona>[-<rung>][-a<n>][-<slice>].md
// Persona, rung and slice names all hyphenate, so the filename is split with the known
// lists: marvin's published registry, else the kit contract's own (PERSONAS, RUNGS,
// GATE_OF in kit-contract.ts, vendored verbatim), for a marvin whose module published nothing.

export type RunRef = RunLink

export const FALLBACK_PERSONAS: readonly string[] = PERSONAS
export const FALLBACK_RUNGS: readonly string[] = RUNGS
export const FALLBACK_GATE_OF: Readonly<Record<string, Gate | null>> = GATE_OF

/** Every gate, in lifecycle order: GATE_OF's gates, each once. */
export const GATES: readonly Gate[] = [...new Set(Object.values(GATE_OF).filter((g): g is Gate => g !== null))]

const bare = (name: string): string => name.replace(/^marvin:/, '')

/** The persona and rung lists the split uses: the registry's, else the contract copies. */
export const knownLists = (reg: MarvinPersonas | null): { personas: string[]; rungs: string[] } => {
  const personas = reg?.personas.map(p => bare(p.name)).filter(Boolean) ?? []
  const rungs = Array.isArray(reg?.rungs) ? reg.rungs.filter((r): r is string => typeof r === 'string' && r.length > 0) : []
  return {
    personas: personas.length ? personas : FALLBACK_PERSONAS.map(bare),
    rungs: rungs.length ? rungs : [...FALLBACK_RUNGS],
  }
}

/** A persona's gate: its registry entry's, else the contract copy's; null for a support run or an unknown persona. */
export const gateOf = (persona: string, reg: MarvinPersonas | null): Gate | null => {
  const name = persona.startsWith('marvin:') ? persona : `marvin:${persona}`
  const entry = reg?.personas.find(p => p.name === name)
  if (entry && (entry.gate === null || GATES.includes(entry.gate))) return entry.gate
  return FALLBACK_GATE_OF[name] ?? null
}

// Repo-relative only: an absolute path (a ledger or a prior report the brief gives to read)
// has a path character before `.marvin`. Each segment is one run of path-safe characters, so
// a path broken by a newline (or any whitespace) never matches across it.
const RUN_PATH =
  /(?<![\w./~\\-])(?:\.\/)?\.marvin\/runs\/[A-Za-z0-9._-]{1,200}\/([A-Za-z0-9_-]{1,64})\/\d{8}T\d{6}Z-([a-z0-9-]{1,200})\.md(?![\w./\\-])/g

// The longest list entry that `rest` is, or starts with followed by `-`.
const longest = (rest: string, list: readonly string[]): string | undefined =>
  [...list].sort((a, b) => b.length - a.length).find(n => rest === n || rest.startsWith(n + '-'))

/** Splits `<persona>[-<rung>][-a<n>][-<slice>]`; null when no known persona leads it. */
export const splitName = (name: string, personas: readonly string[], rungs: readonly string[]): Omit<RunRef, 'key'> | null => {
  const persona = longest(name, personas)
  if (!persona) return null
  let rest = name.slice(persona.length).replace(/^-/, '')
  const rung = rest ? longest(rest, rungs) : undefined
  if (rung) rest = rest.slice(rung.length).replace(/^-/, '')
  const a = /^a(\d{1,4})(?:-|$)/.exec(rest)
  const attempt = a ? Number(a[1]) : undefined
  if (a) rest = rest.slice(a[0].length)
  return {
    persona,
    ...(rung ? { rung } : {}),
    ...(attempt !== undefined ? { attempt } : {}),
    ...(rest ? { slice: rest } : {}),
  }
}

/**
 * The agent's own run path in its brief: the first repo-relative `.marvin/runs/…` path whose
 * persona segment is `subagentType`'s bare name. Absolute paths and other personas' paths
 * (a prior builder's report a validator is told to read) are skipped; null when none is left.
 */
export function parseRunPath(prompt: string, subagentType: string, personas: readonly string[], rungs: readonly string[]): RunRef | null {
  return ownRunPath(prompt, subagentType, personas, rungs)?.link ?? null
}

/** As `parseRunPath`, with the path itself as the brief wrote it (a leading `./` dropped). */
export function ownRunPath(prompt: string, subagentType: string, personas: readonly string[], rungs: readonly string[]): { link: RunRef; path: string } | null {
  if (!subagentType.startsWith('marvin:')) return null
  const own = bare(subagentType)
  // The agent's own name is always known, even to a stale list.
  const names = [...new Set([...personas.map(bare), own])]
  for (const m of prompt.matchAll(RUN_PATH)) {
    const [whole, key = '', name = ''] = m
    const split = splitName(name, names, rungs)
    if (split && split.persona === own) return { link: { key, ...split }, path: whole.replace(/^\.\//, '') }
  }
  return null
}
