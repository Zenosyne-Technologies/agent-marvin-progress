import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { BUILTIN_LABEL, costOf, rateLabelFor } from './pricing'
import type { Rate, Usage } from './pricing'

const PLUGIN = 'marvin-progress'
const NOW = Date.parse('2026-11-26T12:00:00Z')
const DAY_MS = 86_400_000
const sec = (iso: string) => Date.parse(iso) / 1000
const pane = { title: '', isFocused: false, bodyColumns: 120, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as const

type Row = {
  model_prefix: string
  in_usd: number
  out_usd: number
  cache_r_usd: number
  cache_w_usd: number
  cache_w_1h_usd?: number | null
  effective_from: number
}
const rowsOut = (rows: Row[]) => ({ exitCode: 0, stdout: JSON.stringify(rows.map(r => ({ model_version: '', cache_w_1h_usd: null, ...r }))) })
const down = { exitCode: 14, stdout: '' } // sqlite3: "unable to open database file"

type Answer = { exitCode: number; stdout: string }

// The plugin, its `$.process` answered by `answer`; `calls` lists each argv it was asked.
const boot = (on: On, answer: (argv: readonly string[]) => Answer | Promise<Answer>, env: Record<string, string> = { HOME: '/home/u' }, stored: Record<string, unknown> = {}) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, stored)
  mock.env(on, env)
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('tool.register', () => ({ value: {} }) as never)
  on('command.register', () => ({ value: {} }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.spawn', () => ({ model: 'claude-opus-4-8', agentId: 'a1' }))
  on('turn.complete', () => ({ text: '' }) as never)
  const calls: string[][] = []
  const timeouts: (number | undefined)[] = []
  on('process.run', async (_$, e) => {
    calls.push([...e.argv])
    timeouts.push(e.init?.timeoutMs)
    const r = await answer(e.argv)
    return { value: { exitCode: r.exitCode, stdout: r.stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { clock, calls, timeouts }
}

const start = ($: Engine) => ($.session.start as (e: unknown) => Promise<unknown>)({ cwd: '/work', surface: null, isInteractive: false })

// A worker on `model` whose one turn reports `usage`; the pane then shows its cost.
const turn = async ($: Engine, model: string, usage: Usage) => {
  await $.agent.spawn({ tool_use_id: 't1', prompt: 'p', description: 'Priced work', subagentType: 'general-purpose', provider: 'engine', parentModel: model, background: false, fork: false } as never)
  await ($.turn.complete as (e: unknown) => Promise<unknown>)({ agentId: 'a1', reason: 'answer', answer: 'ok', usage: { model, ...usage } })
}

const shows = async ($: Engine, text: RegExp) => {
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: 'marvin-agents', props: pane })
  const found = (await ui.find({ type: 'Text', text })) !== undefined
  await ui.unmount()
  return found
}

const ONE_M: Usage = { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
const WRITE_M: Usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 1e6 }
const near = (a: number, b: number) => expect(Math.abs(a - b) < 1e-9).toBe(true)
const opus = (r: Partial<Row>): Row => ({ model_prefix: 'claude-opus-', in_usd: 5, out_usd: 25, cache_r_usd: 0.5, cache_w_usd: 10, effective_from: 1, ...r })

test('pricing: effective pick', async ($, on) => {
  const { clock } = boot(on, () =>
    rowsOut([
      opus({ in_usd: 5, out_usd: 25, effective_from: sec('2026-01-01T00:00:00Z') }),
      opus({ in_usd: 6, out_usd: 30, effective_from: sec('2026-11-20T00:00:00Z') }),
      opus({ in_usd: 9, out_usd: 90, effective_from: sec('2026-12-01T00:00:00Z') }), // not yet effective
    ]),
  )
  await start($)
  await clock.settle()
  await turn($, 'claude-opus-4-8', ONE_M)
  // two rows for one prefix: the later one that is already effective, 6 + 30
  expect(await shows($, /≈\$36\.0 /)).toBe(true)
  expect(await shows($, /est\. \(rates 2026-11-20\)/)).toBe(true)
})

test('pricing: longest prefix', async () => {
  const r = (prefix: string, input: number): Rate => ({ prefix, version: '', in: input, out: 0, cacheR: 0, cacheW: 0, cacheW1h: null, effectiveFrom: 1 })
  const rates = [r('claude-opus-', 5), r('claude-opus-5-5', 4)]
  const input: Usage = { input_tokens: 1e6, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  expect(costOf('claude-opus-5-5-20261101', input, false, rates)).toBe(4)
  expect(costOf('Claude-Opus-4-8', input, false, rates)).toBe(5)
})

test('pricing: seed label', async ($, on) => {
  const { clock } = boot(on, () => rowsOut([opus({ effective_from: 0 })]))
  await start($)
  await clock.settle()
  await turn($, 'claude-opus-4-8', ONE_M)
  expect(await shows($, /est\. \(seed rates\)/)).toBe(true)
})

test('pricing: 1h write', async () => {
  const r = (prefix: string, w: number, w1h: number | null): Rate => ({ prefix, version: '', in: 0, out: 0, cacheR: 0, cacheW: w, cacheW1h: w1h, effectiveFrom: 1 })
  const rates = [r('claude-sonnet-', 3.75, 6), r('claude-opus-', 6.25, null)]
  expect(costOf('claude-sonnet-4-6', WRITE_M, false, rates)).toBe(6) // the 1-hour rate
  expect(costOf('claude-opus-4-8', WRITE_M, false, rates)).toBe(6.25) // none: the plain write rate
})

test('pricing: haiku long prompt', async () => {
  const haiku: Rate = { prefix: 'claude-haiku-5-5', version: '', in: 0.1, out: 0.5, cacheR: 0.01, cacheW: 0.2, cacheW1h: null, effectiveFrom: 1 }
  const long: Usage = { input_tokens: 20_000, output_tokens: 10_000, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 50_000 }
  // the telemetry path and the built-in path alike: 120K of prompt is over the 100K line, per request
  for (const rates of [[haiku], []]) {
    near(costOf('claude-haiku-5-5', long, true, rates), (20_000 * 0.5 + 10_000 * 2.5 + 50_000 * 0.05 + 50_000 * 1) / 1e6)
    near(costOf('claude-haiku-5-5', long, false, rates), (20_000 * 0.1 + 10_000 * 0.5 + 50_000 * 0.01 + 50_000 * 0.2) / 1e6)
  }
})

test('pricing: built-in rates for the v0.43.0 model set', async () => {
  const all: Usage = { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 1e6 }
  near(costOf('claude-fable-5-2', all, false, []), 8 + 40 + 0.2 + 16)
  near(costOf('claude-fable-5-1', all, false, []), 10 + 50 + 0.25 + 20)
  near(costOf('claude-fable-5', all, false, []), 10 + 50 + 1 + 20)
})

test('pricing: no db', async ($, on) => {
  const { clock, calls } = boot(on, () => rowsOut([opus({})]), {}) // neither TOKEN_TELEMETRY_DB nor HOME
  await start($)
  await clock.settle()
  await turn($, 'claude-opus-4-8', ONE_M)
  expect(calls).toHaveLength(0)
  expect(await shows($, new RegExp(BUILTIN_LABEL.replace(/[().]/g, '\\$&')))).toBe(true)
  expect(await shows($, /≈\$30\.0 /)).toBe(true) // built-in Opus, 5 + 25
})

test('pricing: reader argv and DB path', async ($, on) => {
  const { clock, calls } = boot(on, () => down, { HOME: '/home/u', TOKEN_TELEMETRY_DB: '/data/t.db' })
  await start($)
  await clock.settle()
  expect(calls[0]?.slice(0, 4)).toEqual(['sqlite3', '-readonly', '-json', '/data/t.db'])
  expect(calls[1]?.slice(0, 3)).toEqual(['python3', '-I', '-c'])
  expect(calls[1]?.[4]).toBe('/data/t.db')
})

test('pricing: sqlite3 busy, python3 reads', async ($, on) => {
  const { clock, calls } = boot(on, argv => (argv[0] === 'sqlite3' ? down : rowsOut([opus({ in_usd: 7, out_usd: 0, effective_from: sec('2026-11-01T00:00:00Z') })])), { HOME: '/home/u' })
  await start($)
  await clock.settle()
  await turn($, 'claude-opus-4-8', ONE_M)
  expect(calls.map(c => c[0])).toEqual(['sqlite3', 'python3'])
  expect(await shows($, /est\. \(rates 2026-11-01\)/)).toBe(true)
})

test('pricing: busy db falls back', async ($, on) => {
  const { clock, timeouts } = boot(on, async () => {
    await clock.sleep(5000) // sqlite3 and python3 each hold for the read timeout
    return down
  })
  await start($) // resolves with the mocked clock still at its start: it did not wait on the read
  expect(clock.now()).toBe(NOW)
  await clock.settle()
  expect(timeouts).toEqual([5000]) // sqlite3 is asked, 5 s, and holds
  await turn($, 'claude-opus-4-8', ONE_M)
  expect(await shows($, /≈\$30\.0 /)).toBe(true) // priced at once, from the built-in rates
  await clock.advance(5000)
  await clock.advance(5000)
  expect(timeouts).toEqual([5000, 5000]) // python3 too
  expect(await shows($, new RegExp(BUILTIN_LABEL.replace(/[().]/g, '\\$&')))).toBe(true)
})

test('pricing: cached', async ($, on) => {
  const { clock, calls } = boot(on, () => rowsOut([opus({ effective_from: sec('2026-11-20T00:00:00Z') })]))
  await start($)
  await clock.settle()
  expect(calls).toHaveLength(1)
  await clock.advance(3_600_000) // a second session start the same day
  await start($)
  await turn($, 'claude-opus-4-8', ONE_M)
  await clock.settle()
  expect(calls).toHaveLength(1)
  expect(await shows($, /est\. \(rates 2026-11-20\)/)).toBe(true)
})

test('pricing: a cache older than a day is read again', async ($, on) => {
  const old = { model_prefix: 'claude-opus-', model_version: '', in_usd: 1, out_usd: 1, cache_r_usd: 1, cache_w_usd: 1, cache_w_1h_usd: null, effective_from: 1 }
  const stored = { 'pricing.v1': { shape: 'pricing-1', fetchedAt: NOW - 2 * DAY_MS, rows: [old] } }
  const { clock, calls } = boot(on, () => rowsOut([opus({ effective_from: sec('2026-11-20T00:00:00Z') })]), { HOME: '/home/u' }, stored)
  await start($)
  await clock.settle()
  await turn($, 'claude-opus-4-8', ONE_M)
  expect(calls).toHaveLength(1)
  expect(await shows($, /≈\$30\.0 /)).toBe(true) // the fresh 5 + 25, not the stale 1 + 1
})

test('pricing: a cache under another shape is not read', async ($, on) => {
  const stored = { 'pricing.v1': { shape: 'pricing-0', fetchedAt: NOW, rows: [] } }
  const { clock, calls } = boot(on, () => rowsOut([opus({})]), { HOME: '/home/u' }, stored)
  await start($)
  await clock.settle()
  expect(calls).toHaveLength(1)
})

test('pricing: a total with a built-in-priced run is labelled built-in', async ($, on) => {
  const { clock } = boot(on, () => rowsOut([opus({ effective_from: sec('2026-11-20T00:00:00Z') })]))
  await start($)
  await clock.settle()
  await turn($, 'claude-haiku-5-5', ONE_M) // the table has Opus rows only
  expect(await shows($, new RegExp(BUILTIN_LABEL.replace(/[().]/g, '\\$&')))).toBe(true)
  expect(await shows($, /est\. \(rates/)).toBe(false)
})

test('pricing: a model the table does not price is labelled built-in', async () => {
  const rates: Rate[] = [{ prefix: 'claude-opus-', version: '', in: 5, out: 25, cacheR: 0.5, cacheW: 10, cacheW1h: null, effectiveFrom: 1 }]
  expect(rateLabelFor('claude-opus-5-5', rates, 'est. (rates 2026-11-20)')).toBe('est. (rates 2026-11-20)')
  expect(rateLabelFor('claude-haiku-5-5', rates, 'est. (rates 2026-11-20)')).toBe(BUILTIN_LABEL)
})
