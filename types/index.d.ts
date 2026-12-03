/** A persona's lifecycle gate, as marvin's contract declares it (`Gate` in marvin's types; a contract file imports nothing). */
export type Gate = 'build' | 'validate-completion' | 'validate-security' | 'validate-visual' | 'document'

/** One task of the epic as the orchestrator plans it; `persona` is the planned build persona (`marvin:developer-micro`). */
export type PlannedTask = {
  key: string
  title: string
  size?: 'xs' | 's' | 'm' | 'l' | 'xl'
  persona?: string
  after: string[]
}

/** The milestone and epic the orchestrator reports through `progress`; gates come from the runs, never from here. */
export type Flow = {
  milestone?: string
  epic?: string
  tasks: PlannedTask[]
  /** Keys reported closed, each once; `done` is their count. */
  closed: string[]
  done: number
  isFinished: boolean
}

/** Where a task stands, derived from its runs: the gate, the round (the path's `a<n>`, else a session-local count) and the status. */
export type TaskState = {
  key: string
  gate: Gate
  round: number
  rung?: string
  attempt?: number
  status: 'running' | 'passed' | 'failed' | 'closed'
}

/** A run's own write path, split: issue key (or `adhoc`), bare persona, optional rung, attempt and slice. */
export type RunLink = { key: string; persona: string; rung?: string; attempt?: number; slice?: string }

/** A validator's reserved final line; `?` when it was missing or malformed. */
export type Verdict = 'PASS' | 'FAIL' | 'NOTES' | '?'

export type AgentStatus = 'running' | 'done' | 'failed'

export type AgentRun = {
  id: string
  agentId?: string
  type: string
  description: string
  model: string
  effort?: string
  status: AgentStatus
  startedAt: number
  endedAt?: number
  contextTokens: number
  contextMax: number
  tokens: number
  costUsd: number
  steps: number
  round: number
  /** The round is a count of this session's build dispatches, not the ledger's (drawn `~n`). */
  isRoundLocal?: boolean
  /** Marvin runs only: the brief's own run path, split; absent on an unlinked or non-Marvin run. */
  link?: RunLink
  /** The persona's gate when linked; null for a support run (ponytail, researcher, codex). */
  gate?: Gate | null
  /** A `marvin:*` run in a Marvin session whose brief carried no parseable own path. */
  isUnlinked?: boolean
  /** A validator's `VERDICT:` line once its turn completed. */
  verdict?: Verdict
  /** Self-reported by the worker through the `step` tool. */
  stepDone?: number
  stepTotal?: number
  stepNote?: string
  /**
   * The run's own report path as its brief names it (repo-relative, capped). Session-only:
   * the fleet status file never carries it. No other text of the brief is kept.
   */
  reportPath?: string
}

// One row of token-telemetry's `pricing` table, USD per million tokens.
export type Rate = {
  prefix: string
  version: string
  in: number
  out: number
  cacheR: number
  cacheW: number
  cacheW1h: number | null
  effectiveFrom: number
}

// Prices for the cost estimate: telemetry rates once read, with the label naming them.
export type Pricing = { rates: Rate[]; label: string; isLoaded: boolean; isRetried: boolean }

export type Panel = {
  isCompact: boolean
  isDoneCollapsed: boolean
  autoOpenedFor: string
  /**
   * Written by 0.1.x–0.2.x, whose band had a ✕ that hid it. Since 0.3.0 the band has no
   * close and nothing reads this: a session that stored `true` shows its band again.
   */
  isBandDismissed?: boolean
  /** The band's body is shown (its Show/Hide toggle, 0.3.1); absent means hidden. */
  isBandOpen?: boolean
  /** The Marvin widget was opened by itself this session (once; closing it is the person's to keep). */
  isWidgetOffered?: boolean
  /** The runs whose detail card is open, by run id (absent in state written before v0.2.0). */
  openRuns?: string[]
}

/** Whether the session is one Marvin's run-state hooks serve (`null` until checked). */
export type Session = { isMarvin: boolean | null }

/**
 * A session's status file, `<its git-dir>/marvin-progress.json`: written by every Marvin
 * session's mod, read by a fleet master's. Every string is capped (titles and `blocked`
 * at 120); no prompts, no transcript text, no run-report contents, no question bodies.
 */
export type Snapshot = {
  v: 1
  session_id: string
  updated: number
  /** When the writing session first started (kept across its reloads): who keeps a shared worktree's file. */
  started?: number
  epic?: { key: string; title: string }
  tasks: { done: number; total: number }
  active?: { key: string; gate: Gate | null; round: string; verdict?: string }
  /** Running personas with their resolved costume slugs. */
  crew: { persona: string; avatar: string }[]
  /** The agents pane's rows, newest 30. */
  agents: AgentRun[]
  ctx_pct: number
  est_cost_usd: number
  rate_label: string
  state: 'working' | 'idle' | 'waiting'
  /** The blocking prompt's header line (a question or plan approval, or `permission: <tool>`). */
  blocked?: string
}

/** One worktree's labelled Docker memory, as the resource gate measured it. */
export type WorktreeRam = { mb: number; pct: number; over: boolean }

/**
 * The resource gate's snapshot, `<main checkout's git-dir>/marvin-resource.json` (marvin's
 * `marvin-resource-gate.sh` writes it; the mod only reads it). Checked field by field, every
 * string clipped to 120; `since` in seconds, `updated` in epoch ms.
 */
export type Ram = {
  v: 1
  updated: number
  floor_pct: number
  run_max_pct: number
  host: { total_mb: number; free_mb: number; free_pct: number }
  vm: { total_mb: number; free_mb: number; free_pct: number } | null
  queue: { holder: { project: string; worktree: string; cmd: string; since: number } | null; waiters: number }
  slots: number
  stacks: { project: string; owner: string; since: number }[]
  worktrees: ({ project: string; owner: string } & WorktreeRam)[]
}

/**
 * One child epic (fleet) or unit (sub-session) as its master sees it: no data (`snapshot` null)
 * when the marker has no status file; `ram` the gate's reading for its worktree, when there is one.
 */
export type FleetRow = { epic: string; snapshot: Snapshot | null; stale: boolean; questions: number; ram?: WorktreeRam }

/**
 * The master's view of its children, polled every 5 s; `dropped` names what failed a guard, once
 * each. `mode` is the master marker's (`sub` for sub-sessions); `ram` the gate's snapshot, null
 * when there is none (the RAM column hidden); `unitKeys` every unit seen this session under
 * `mode=sub`, so a merged unit whose worktree is gone still counts as a unit on the band.
 */
export type Fleet = {
  isMaster: boolean
  rows: FleetRow[]
  dropped: string[]
  expanded: string | null
  mode: 'fleet' | 'sub'
  ram: Ram | null
  unitKeys: string[]
}

/** The main loop as the status file reports it: context fill, a turn in progress, a blocking prompt. */
export type MainLoop = { ctxPct: number; isBusy: boolean; blocked: string | null; blockedBy: 'question' | 'permission' | null }

declare module 'claude-code' {
  interface PluginState {
    'marvin-progress': {
      flow: Flow | null
      agents: AgentRun[]
      panel: Panel
      now: number
      pricing: Pricing
      session: Session
      /** `marvin:*` Agent calls between the tool call and the spawn (the band's safety net). */
      inflight: number
      fleet: Fleet
      main: MainLoop
    }
  }
}
