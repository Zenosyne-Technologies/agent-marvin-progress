// Vendored verbatim from marvin's hooks/progress/contract.ts (kit commit dacc6b580d411504a799e31582dad135cc05b1c9); update by copying, never by editing.
// Everything below this header is that file byte for byte (kit-contract.test.ts holds the mod's derived values to it).

// The progress-panel contract: pure data, no `$`, exports only. The kit side of the seam with the optional
// `marvin-progress` mod; the prose owner is templates/marvin/agents/progress-panel.md, and
// scripts/validate-kit.sh `progress-contract` holds the two in step (one persona/gate row each way, and PERSONAS
// equal to the agents/*.md `name:` set).

export type Gate = 'build' | 'validate-completion' | 'validate-security' | 'validate-visual' | 'document'
export type Tier = 'orchestrator' | 'heavy' | 'small' | 'micro' | 'ladder' | 'frontier' | 'other'

// One persona per line, `marvin:<name>`, in the order of GATE_OF.
export const PERSONAS: readonly string[] = [
  'marvin:developer',
  'marvin:developer-small',
  'marvin:developer-micro',
  'marvin:escalation-small-xhigh',
  'marvin:escalation-high',
  'marvin:escalation-xhigh',
  'marvin:escalation-max',
  'marvin:escalation-frontier',
  'marvin:validator-completion',
  'marvin:validator-security',
  'marvin:validator-visual',
  'marvin:documenter',
  'marvin:ponytail',
  'marvin:researcher',
  'marvin:codex',
]

// Known ladder rungs, used with PERSONAS to split a run-path filename (personas, rungs and slices all hyphenate).
export const RUNGS: readonly string[] = ['small-xhigh', 'high', 'xhigh', 'max', 'frontier']

// persona -> the VERDICT: values its final message may carry (owner of the line: validation-agent.md; enforced by
// scripts/marvin-subagent-gate.sh, which `progress-contract` holds equal to this).
export const VERDICTS: Readonly<Record<string, readonly string[]>> = {
  'marvin:validator-completion': ['PASS', 'FAIL'],
  'marvin:validator-security': ['PASS', 'FAIL'],
  'marvin:validator-visual': ['PASS', 'NOTES'],
}

// persona -> gate; null = no gate (a support run under its issue key). One entry per line.
export const GATE_OF: Readonly<Record<string, Gate | null>> = {
  'marvin:developer': 'build',
  'marvin:developer-small': 'build',
  'marvin:developer-micro': 'build',
  'marvin:escalation-small-xhigh': 'build',
  'marvin:escalation-high': 'build',
  'marvin:escalation-xhigh': 'build',
  'marvin:escalation-max': 'build',
  'marvin:escalation-frontier': 'build',
  'marvin:validator-completion': 'validate-completion',
  'marvin:validator-security': 'validate-security',
  'marvin:validator-visual': 'validate-visual',
  'marvin:documenter': 'document',
  'marvin:ponytail': null,
  'marvin:researcher': null,
  'marvin:codex': null,
}

export const COSTUMES: readonly string[] = ['engineer', 'builder', 'racer', 'detective', 'inspector', 'guard', 'painter', 'scribe', 'ponytail', 'courier', 'climber', 'astronaut', 'conductor', 'generic']
export const MOTIONS: readonly string[] = ['walk', 'turn', 'tap', 'run', 'sweep', 'tick', 'bob', 'scribble', 'swish', 'climb', 'float']

// Appended to every marvin:* brief at spawn. Held clean by contract: no reserved `<TOKEN>:` line, no run path.
export const STEP_TEXT =
  'Progress reporting: before other work, call `mcp__marvin-progress__step` with `total` (your plan in 3-8 steps) and `done: 0`; call it again with `done` and a few-word `note` as each step finishes. It only draws a progress bar and is never part of your final message.'

// Band order, true on both Claude Code band models. 2.1.318: one shared chain, one row; progress
// draws [mine][next], the open-questions sidebar [next][mine]. 2.1.330+: one row per plugin in an
// `AbovePromptList`; progress's list hook moves its row first, marvin's moves its row last.
export const BAND_ORDER = { progress: 'first', questions: 'last' } as const

// The fleet role marker's `mode=` line (`<git-dir>/marvin-fleet`; prose owner progress-panel.md): an exact
// `mode=sub` marks sub-session mode; absent or any other value reads as fleet. The mod vendors this file.
export const MARKER_MODES = ['fleet', 'sub'] as const
// The fleet pane's title under `mode=sub` is `Sub-sessions · <milestone>`.
export const SUB_PANE_TITLE = 'Sub-sessions'
