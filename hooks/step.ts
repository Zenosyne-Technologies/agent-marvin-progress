import type { MarvinPersonas } from 'marvin'

import { STEP_TEXT } from './kit-contract'

export const STEP_TOOL = 'mcp__marvin-progress__step'

/** The most steps a worker's `done` or `total` may say; anything past it is not a count. */
export const STEP_MAX = 1000

/** A `step` call's `done` or `total`: a whole number in 0..STEP_MAX, else undefined (keep the previous). */
export const stepCount = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= STEP_MAX ? v : undefined)

// The kit contract's `STEP_TEXT` (kit-contract.ts, vendored verbatim). Marvin publishes the
// same text as `personas.step_text`; this is the fallback when it does not.
export const STEP_FALLBACK: string = STEP_TEXT

// The contract rule (progress-panel.md): the sub-agent gate and the run-state sync read
// the brief as rewritten, so the text holds no kit reserved line (`<TOKEN>:`) and no run path.
const RESERVED_LINE = /(TRACKER|INFORMATION|WORKTREE|SURFACES|GUARDRAILS|UNRELATED|VERDICT):/
export const obeysContract = (text: string): boolean => !RESERVED_LINE.test(text) && !text.includes('.marvin/runs/')

// The registry's text when it is non-empty and obeys the contract; else the built-in.
export function stepTextOf(reg: MarvinPersonas | null): string {
  const text = reg?.step_text
  return typeof text === 'string' && text.trim() !== '' && obeysContract(text) ? text : STEP_FALLBACK
}

// The brief as dispatched: unchanged when it already names the tool.
export const withStep = (prompt: string, reg: MarvinPersonas | null): string =>
  prompt.includes(STEP_TOOL) ? prompt : `${prompt}\n\n${stepTextOf(reg)}`
