import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { MainLoop } from '../../types'
import { windowOf } from '../draw'
import { MAIN_DEFAULT } from '../state'
import { cap, changed, isWriting } from './writer'

// The main loop's own facts for the status file: its context fill, that a turn is under
// way, and what it is blocked on (⚑): a question put to the person, or a permission prompt
// the person is shown. Bookkeeping only: no verdict is changed, no result replaced, and
// nothing here waits for a write before the dialog it notes.

const main = atom({ plugin: 'marvin-progress', key: 'main' } as const, MAIN_DEFAULT)

// The main-loop tools that put a question to the person (the session is blocked while they run).
const QUESTION_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode'])
// The tools whose call changes what the file says (the flow, a worker's steps, a dispatch).
const WATCHED = new Set(['mcp__marvin-progress__progress', 'mcp__marvin-progress__step', 'Agent'])

// Main-loop asks a person answers, by tool call: `isPrompted` once the dialog is shown.
// Per call, so one call resolving never clears another's prompt. Module scope: a reload
// starts empty, as the calls in flight end with the old module.
const asks = new Map<string, { tool: string; isPrompted: boolean }>()

// Never throws, and never waits for the write: it runs around the tool calls themselves.
async function setMain($: EngineInterface, patch: Partial<MainLoop>): Promise<void> {
  try {
    await update($, main, m => ({ ...m, ...patch }))
    void changed($)
  } catch {
    // Bookkeeping only.
  }
}

// The flag follows the oldest prompted ask; a question put to the person stands over it.
async function syncAsks($: EngineInterface): Promise<void> {
  try {
    const m = await read($, main)
    if (m.blockedBy === 'question') return
    const shown = [...asks.values()].find(a => a.isPrompted)
    const blocked = shown ? cap(`permission: ${shown.tool}`) : null
    if (blocked !== m.blocked) await setMain($, { blocked, blockedBy: blocked ? 'permission' : null })
  } catch {
    // Bookkeeping only.
  }
}

async function dropAsk($: EngineInterface, id: string): Promise<void> {
  if (asks.delete(id)) await syncAsks($)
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

/** The main loop's hooks: registered first, so they are outermost and see the state the others left. */
export function registerMainLoop(on: On): void {
  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    if (e.agentId || !isWriting()) {
      const out = await next(e)
      if (WATCHED.has(tool)) void changed($)
      return out
    }
    if (QUESTION_TOOLS.has(tool)) {
      // Waiting for the person from before the dialog until it is answered.
      await setMain($, { blocked: blockedLine(tool, e as unknown as Record<string, unknown>), blockedBy: 'question' })
      try {
        return await next(e)
      } finally {
        await setMain($, { blocked: null, blockedBy: null })
        await syncAsks($)
      }
    }
    try {
      return await next(e)
    } finally {
      // The backstop: a call's own ask ends with it at the latest.
      if (e.tool_use_id) await dropAsk($, e.tool_use_id)
      if (WATCHED.has(tool)) void changed($)
    }
  })

  // An `ask` for a main-loop call that a person answers (`approver: 'person'`; a host's
  // callback or a headless run has no person to wait on) is noted, not yet flagged: the
  // mode may still settle it (auto mode's classifier). The verdict is returned as given.
  on('tool.check', async ($, e, next) => {
    const out = await next(e)
    if (isWriting() && !e.agentId && e.tool_use_id && e.approver === 'person' && out?.decision === 'ask' && !QUESTION_TOOLS.has(e.tool)) {
      asks.set(e.tool_use_id, { tool: e.tool, isPrompted: false })
    }
    return out
  })

  // The dialog is shown to the person: classic PermissionRequest fires for it. Settled by
  // a settings hook (its `decision`), nobody waits; else the ask is flagged ⚑. The event
  // names no call, so it takes the oldest unprompted ask for the tool.
  on('classic.PermissionRequest', async ($, e, next) => {
    const out = await next(e)
    try {
      const ask = e.agent_id ? undefined : [...asks.entries()].find(([, a]) => a.tool === e.tool_name && !a.isPrompted)
      if (ask) {
        if (out && typeof out === 'object' && 'decision' in out && out.decision) asks.delete(ask[0])
        else ask[1].isPrompted = true
        await syncAsks($)
      }
    } catch {
      // Bookkeeping only.
    }
    return out
  })

  // Refused (by the person, a rule or the classifier): no longer waiting.
  on('classic.PermissionDenied', async ($, e, next) => {
    const out = await next(e)
    if (!e.agent_id && e.tool_use_id) await dropAsk($, e.tool_use_id)
    return out
  })

  // The run-in-background pill draws under a call that is running, so its prompt was
  // answered: the nearest signal the engine gives (the dialog is the engine's alone, and
  // no event marks its answer). The drawing passes through untouched.
  on('ui.render', { component: 'ToolProgress' }, async ($, e, next) => {
    const id = e.props.tool_use_id
    if (asks.has(id)) void dropAsk($, id)
    return next(e)
  })
}

// The rest is called from register.tsx's own hooks (a module registers an event once
// without a matcher), each after its own state update.

/** A main-loop model request: its context fill, and that a turn is under way. */
export async function noteMainStep($: EngineInterface, model: string, u: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }): Promise<void> {
  if (!isWriting()) return
  const used = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0)
  await setMain($, { ctxPct: Math.min(100, (used / windowOf(model)) * 100), isBusy: true })
}

/** The main loop's turn ended. */
export async function noteMainEnd($: EngineInterface): Promise<void> {
  if (isWriting()) await setMain($, { isBusy: false })
}
