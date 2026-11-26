export type Phase = 'plan' | 'design' | 'delegate' | 'review' | 'close'

export type PlannedTask = {
  title: string
  tier: string
  after: number[]
}

export type Flow = {
  title: string
  total: number
  done: number
  running: number
  phase: Phase
  isFinished: boolean
  tasks: PlannedTask[]
}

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
  /** Self-reported by the worker through the `step` tool. */
  stepDone?: number
  stepTotal?: number
  stepNote?: string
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
}

declare module 'claude-code' {
  interface PluginState {
    'marvin-progress': {
      flow: Flow | null
      agents: AgentRun[]
      panel: Panel
      now: number
      pricing: Pricing
    }
  }
}
