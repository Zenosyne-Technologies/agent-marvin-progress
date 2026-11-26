import type { MarvinPersonas } from 'marvin'

export const STEP_TOOL = 'mcp__marvin-progress__step'

// Built-in copy of the kit's `STEP_TEXT` (hooks/progress/contract.ts), verbatim. Marvin
// publishes the same text as `personas.step_text`; this is the fallback when it does not.
export const STEP_FALLBACK =
  'Progress reporting: before other work, call `mcp__marvin-progress__step` with `total` (your plan in 3-8 steps) and `done: 0`; call it again with `done` and a few-word `note` as each step finishes. It only draws a progress bar and is never part of your final message.'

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
