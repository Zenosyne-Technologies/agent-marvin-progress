import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { AgentRun, Pricing, RunLink } from '../types'
import { registerBand, registerBandOrder } from './band'
import { registerFleetPane } from './fleet/pane'
import { startReader } from './fleet/reader'
import { noteMainEnd, noteMainStep, registerMainLoop } from './fleet/mainloop'
import { cap, changed, startWriter } from './fleet/writer'
import { norm, windowOf } from './draw'
import { mergeFlow } from './flow'
import type { ProgressInput } from './flow'
import { registerPane } from './pane'
import { registerTasks } from './tasks'
import { offerWidget, registerWidget } from './widget'
import { costOf, loadRates } from './pricing'
import { gateOf, knownLists, ownRunPath } from './runpath'
import { PRICING_DEFAULT, autoOpen, detectLang, marvinSession, openPane, refreshRegistry, setLang, togglePane, tr } from './state'
import { STEP_TOOL, stepCount, withStep } from './step'
import { parseVerdict } from './verdict'

const flow = atom({ plugin: 'marvin-progress', key: 'flow' } as const, null)
const agents = atom({ plugin: 'marvin-progress', key: 'agents' } as const, [])
const now = atom({ plugin: 'marvin-progress', key: 'now' } as const, 0)
const pricing = atom({ plugin: 'marvin-progress', key: 'pricing' } as const, PRICING_DEFAULT)
const inflight = atom({ plugin: 'marvin-progress', key: 'inflight' } as const, 0)

const TOOL = 'mcp__marvin-progress__progress'
const isMarvinType = (type: string): boolean => /^marvin:/.test(type)
// A run path is about 130 characters; anything past this is not one the kit writes.
const REPORT_PATH_CAP = 300

// The `progress` tool's description reaches the model; its when-to-call sentence is
// progress-panel.md's ("The orchestrator's calls"), word for word.
const PROGRESS_DESCRIPTION =
  'Report Marvin milestone and epic progress to the band above the prompt and the agents panel. ' +
  'Call it at milestone or epic start, on a re-plan, at task close and at epic end. Never per gate; the mod derives gates from the runs. ' +
  'Fields left out keep their value: `tasks` replaces the planned list, `closed` adds the keys of tasks that closed, `finished: true` ends the epic; ' +
  'a new milestone or epic starts a new flow. For the main session only: a call from a subagent is ignored (workers report with `step`).'

// Reads the telemetry rates into the `pricing` state (a session start always asks; the
// store answers unless a day has passed), and once more after a failed read, and resolves
// with what is known right now: the built-in rates until it has read them, so a cost is
// never waited for.
let isReading = false
async function warmRates($: EngineInterface, isSessionStart = false): Promise<Pricing> {
  const known = await read($, pricing)
  if (isReading) return known
  if (!isSessionStart && known.isLoaded && (known.rates.length > 0 || known.isRetried)) return known
  isReading = true
  void readRates($, known.isLoaded && !isSessionStart).catch(() => undefined)
  return known
}

async function readRates($: EngineInterface, isRetry: boolean): Promise<void> {
  try {
    const r = await loadRates($)
    await update($, pricing, () => ({ rates: r.rates, label: r.label, isLoaded: true, isRetried: isRetry }))
  } finally {
    isReading = false
  }
}

// What a spawn adds to the run: its own run path, split, and the gate it is at.
type Linked = Pick<AgentRun, 'link' | 'gate' | 'isUnlinked' | 'round' | 'isRoundLocal'>

const linkOf = (link: RunLink | null, gate: AgentRun['gate'], list: readonly AgentRun[], description: string): Linked => {
  if (!link) {
    const round = 1 + list.filter(a => description && norm(a.description) === norm(description)).length
    return { isUnlinked: true, round }
  }
  // The ledger's round when the path names it; else this session's build dispatches for the key.
  const builds = list.filter(a => a.link?.key === link.key && a.gate === 'build').length + (gate === 'build' ? 1 : 0)
  return { link, gate, round: link.attempt ?? Math.max(1, builds), isRoundLocal: link.attempt === undefined }
}

// The `marvin:*` Agent calls counted in `inflight` and not yet spawned. Module scope: a
// reload starts it empty (and `inflight` never drops below 0).
const undispatched = new Set<string>()
async function settleDispatch($: EngineInterface, id: string): Promise<void> {
  if (undispatched.delete(id)) await update($, inflight, n => Math.max(0, n - 1))
}

export const register: Register = (on, options) => {
  // First, so the main-loop hooks are outermost: each sees the state the others left.
  registerMainLoop(on)

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    setLang(await detectLang($, options.language))
    // Rates are read later, never awaited here: a busy database must not hold the session start.
    void warmRates($, true)
    await refreshRegistry($)
    await marvinSession($)
    // The desktop app's widget seat: the Marvin glance, once per session (nothing on a terminal).
    await offerWidget($)
    await $.tool.register({
      name: 'progress',
      description: PROGRESS_DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          milestone: { type: 'string', description: 'The milestone title, a few words.' },
          epic: { type: 'string', description: 'The epic title, a few words.' },
          tasks: {
            type: 'array',
            description: "The epic's planned tasks in order, by issue key.",
            items: {
              type: 'object',
              properties: {
                key: { type: 'string', description: 'The issue key, e.g. AOS-312.' },
                title: { type: 'string', description: 'A few words.' },
                size: { type: 'string', enum: ['xs', 's', 'm', 'l', 'xl'] },
                persona: { type: 'string', pattern: '^marvin:[a-z0-9-]+$', description: 'The planned build persona, e.g. marvin:developer-micro.' },
                after: { type: 'array', items: { type: 'string' }, description: 'Keys of the tasks this one waits for.' },
              },
              required: ['key', 'title', 'after'],
            },
          },
          closed: { type: 'array', items: { type: 'string' }, description: 'Keys of tasks that closed since the last call.' },
          finished: { type: 'boolean', description: 'True once the epic is closed.' },
        },
      },
      // In the orchestrator's tool list, not behind ToolSearch: the kit tells it to call
      // `progress` only when it is listed there (progress-panel.md).
      isDeferred: false,
    })
    await $.tool.register({
      name: 'step',
      description:
        'For Marvin workers: report progress on your own task to the agents panel. ' +
        'Right after reading the brief, call it with `total` (your plan in 3-8 steps) and `done: 0`; ' +
        'call it again as each step finishes. Cheap and silent: it only draws a bar, is progress-only, and is never part of your final message.',
      inputSchema: {
        type: 'object',
        properties: {
          done: { type: 'integer', minimum: 0, description: 'Steps finished so far.' },
          total: { type: 'integer', minimum: 1, description: 'Steps planned; may change if the plan changes.' },
          note: { type: 'string', description: 'The step in progress, a few words.' },
        },
        required: ['done'],
      },
      // In every agent's tool list, not behind ToolSearch: workers do not go looking for it.
      isDeferred: false,
    })
    await $.command.register({
      name: 'marvin-agents',
      description: 'Show or hide the panel of subagents: running, planned and done, grouped by issue key with their gates',
    })
    await $.command.register({
      name: 'marvin-tasks',
      description: "Show or hide the band's details under the progress row: the tasks behind its x/y, running, up next and done",
    })
    await $.command.register({
      name: 'marvin-fleet',
      description: "Show or hide the fleet view: a fleet master's child epics, their progress, crew, spend and who waits for you",
    })

    // Ticks the running agents' clocks; quiet when nothing runs.
    $.clock.every(1000, () => {
      void (async () => {
        const list = await read($, agents)
        if (!list.some(a => a.status === 'running')) return
        const at = await $.clock.now()
        await update($, now, () => at)
        // A tick that lands as the module unloads (a reload, the session's end) has nothing to tell.
      })().catch(() => undefined)
    })
    // The fleet view: this session's status file, then (in a master) its children's.
    // Not awaited: a git call or a slow disk must not hold the session start.
    void (async () => {
      await startWriter($)
      await startReader($)
    })().catch(() => undefined)
    return started
  })

  on('command.run', { command: 'marvin-agents' }, async ($, e) => {
    // `/marvin-agents open` opens the panel, or brings it forward from behind another tab, without toggling it.
    if ((e.args ?? '').trim() === 'open') {
      await openPane($)
      return { text: tr().opened }
    }
    const isOpen = await togglePane($)
    return { text: isOpen ? tr().opened : tr().closed }
  })

  on('tool.call', { tool: TOOL }, async ($, e) => {
    // The flow is the main session's: a call from a worker's loop carries its agentId
    // and changes nothing, or any subagent could rename, finish or close it.
    if (e.agentId) return { result: 'ignored: only the main session reports the flow' }
    const input = e as unknown as ProgressInput
    await refreshRegistry($)
    const next = await update($, flow, p => mergeFlow(p, input))
    if (next && Array.isArray(input.tasks) && input.tasks.length) await autoOpen($, `flow:${next.milestone ?? ''}/${next.epic ?? ''}`)
    const total = next ? Math.max(next.tasks.length, next.done) : 0
    return { result: !next ? "ok" : next.isFinished ? `ok: ${tr().done}` : total ? `ok: ${next.done}/${total}` : "ok" }
  })

  // A worker's own progress: the call runs in the worker's loop, so agentId names it. The
  // schema is advice to the model, not a check: `done`/`total` other than a whole number in
  // 0..1000 keep their previous value, and a `note` that is not a string is no note.
  on('tool.call', { tool: STEP_TOOL }, async ($, e) => {
    const input = e as unknown as { done?: unknown; total?: unknown; note?: unknown }
    const agentId = e.agentId
    if (!agentId) return { result: 'ignored: only subagents report steps' }
    let matched = false
    await update($, agents, list =>
      list.map(a => {
        if (a.agentId !== agentId) return a
        matched = true
        const total = stepCount(input.total) ?? a.stepTotal ?? 0
        const done = stepCount(input.done) ?? a.stepDone ?? 0
        const note = typeof input.note === 'string' ? cap(input.note.trim()) : ''
        return { ...a, stepTotal: total, stepDone: total ? Math.min(total, done) : done, stepNote: note || undefined }
      }),
    )
    return { result: matched ? 'ok' : `ignored: no panel row for agent ${agentId}` }
  })

  // Safety net: a Marvin dispatch moves the band (its faint layer) before the spawn lands,
  // even when the orchestrator never reports a flow. It counts only until the spawn: from
  // then the run itself is tracked (a foreground Agent call lasts the whole run, and would
  // otherwise count twice). `undispatched` holds the calls not yet spawned, by tool_use_id.
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    if (!isMarvinType(String(e.subagent_type ?? ''))) return next(e)
    if (!(await marvinSession($))) return next(e)
    const id = String(e.tool_use_id ?? '')
    undispatched.add(id)
    await update($, inflight, n => n + 1)
    try {
      return await next(e)
    } finally {
      await settleDispatch($, id)
    }
  })

  on('agent.spawn', async ($, e, next) => {
    // Every `marvin:*` brief gets the step-reporting text (registry's, else the built-in).
    // The registry is read before the spawn so a late-published text is the one appended.
    const regBefore = await refreshRegistry($)
    const started = await next(isMarvinType(e.subagentType) ? { ...e, prompt: withStep(e.prompt, regBefore) } : e)
    if (started.deny !== undefined) return started

    await settleDispatch($, String(e.tool_use_id ?? ''))
    const reg = await refreshRegistry($)
    const isMarvin = await marvinSession($)
    const isWorker = isMarvin && isMarvinType(e.subagentType)
    // The brief's own write path (approach A): read here, at spawn, from the prompt as briefed.
    // Only the path is kept from the brief (for the detail card); never any other text of it.
    let link: RunLink | null = null
    let reportPath: string | undefined
    if (isWorker) {
      const lists = knownLists(reg)
      const own = ownRunPath(e.prompt, e.subagentType, lists.personas, lists.rungs)
      link = own?.link ?? null
      reportPath = own ? cap(own.path, REPORT_PATH_CAP) : undefined
    }
    const at = await $.clock.now()
    await update($, agents, list => {
      const base = {
        id: started.agentId ?? e.tool_use_id,
        agentId: started.agentId,
        type: e.subagentType,
        description: e.description,
        model: started.model,
        status: 'running' as const,
        startedAt: at,
        contextTokens: 0,
        contextMax: windowOf(started.model),
        tokens: 0,
        costUsd: 0,
        steps: 0,
      }
      const extra: Linked = isWorker
        ? linkOf(link, link ? gateOf(link.persona, reg) : undefined, list, e.description)
        : { round: 1 + list.filter(a => e.description && norm(a.description) === norm(e.description)).length }
      const run: AgentRun = { ...base, ...extra, ...(reportPath ? { reportPath } : {}) }
      return [...list.filter(a => a.id !== run.id), run].slice(-200)
    })
    await update($, now, () => at)
    if (isWorker) {
      const f = await read($, flow)
      await autoOpen($, f && !f.isFinished ? `flow:${f.milestone ?? ''}/${f.epic ?? ''}` : 'marvin')
    } else if (options.autoOpen === 'any') {
      await autoOpen($, 'any-agent')
    }
    void changed($)
    return started
  })

  // Each model request of a subagent: live context, tokens and cost.
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    const agentId = e.agentId
    const usage = result.usage
    if (!agentId && usage) await noteMainStep($, usage.model || e.model, usage)
    if (!agentId || !usage) return result

    const model = usage.model || e.model
    const { rates } = await warmRates($)
    await update($, agents, list =>
      list.map((a): AgentRun =>
        a.agentId !== agentId
          ? a
          : {
              ...a,
              model,
              effort: typeof e.effort === 'string' ? e.effort : a.effort,
              status: 'running',
              endedAt: undefined,
              contextTokens:
                (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.output_tokens || 0),
              contextMax: windowOf(model),
              tokens:
                a.tokens + (usage.input_tokens || 0) + (usage.output_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0),
              costUsd: a.costUsd + costOf(model, usage, true, rates),
              steps: a.steps + 1,
            },
      ),
    )
    void changed($)
    return result
  })

  on('turn.complete', async ($, e, next) => {
    const out = await next(e)
    const agentId = e.agentId
    if (!agentId) {
      await noteMainEnd($)
      return out
    }
    const at = await $.clock.now()
    const { rates } = await warmRates($)
    // The final text as it left the chain (a hook beneath may have rewritten it).
    const text = typeof out?.text === 'string' ? out.text : e.answer
    await update($, agents, list =>
      list.map((a): AgentRun => {
        if (a.agentId !== agentId) return a
        // A run whose steps went unseen still gets the turn's own sum.
        const fallback = a.steps === 0 && e.usage
        // A validator's verdict is its VERDICT line, in its gate's own values; anything else is `?`.
        // A run that ended in an error carries no verdict, whatever its text says.
        const isValidatorRun = !!a.gate?.startsWith('validate-')
        const verdict = isValidatorRun ? (e.reason === 'answer' ? (parseVerdict(text ?? '', a.gate) ?? '?') : '?') : undefined
        return {
          ...a,
          status: e.reason === 'answer' ? 'done' : 'failed',
          endedAt: at,
          ...(verdict ? { verdict } : {}),
          ...(fallback && e.usage
            ? {
                model: e.usage.model || a.model,
                tokens: e.usage.input_tokens + e.usage.output_tokens + e.usage.cache_read_input_tokens + e.usage.cache_creation_input_tokens,
                costUsd: costOf(e.usage.model || a.model, e.usage, false, rates),
              }
            : {}),
        }
      }),
    )
    await update($, now, () => at)
    void changed($)
    return out
  })

  registerPane(on)
  registerTasks(on)
  registerWidget(on)
  registerFleetPane(on)
  registerBand(on)
  registerBandOrder(on)
}
