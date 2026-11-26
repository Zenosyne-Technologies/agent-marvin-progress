import type { EngineInterface } from 'claude-code'

import type { Rate } from '../types'

export type { Rate }

// Prices come from token-telemetry's `pricing` table when it can be read, else from
// the built-in table below. Reading never blocks the panel: see `loadRates`.

export type Usage = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

export const BUILTIN_LABEL = 'est. (built-in rates)'
export const SEED_LABEL = 'est. (seed rates)'

const CACHE_KEY = 'pricing.v1'
const SHAPE = 'pricing-1'
const DAY_MS = 86_400_000
const READ_MS = 5000

const QUERY =
  "SELECT model_prefix, model_version, in_usd, out_usd, cache_r_usd, cache_w_usd, cache_w_1h_usd, effective_from FROM pricing WHERE provider = 'anthropic'"

// Fallback when sqlite3 cannot read the file (it fails while token-telemetry writes it).
const PY = `import sqlite3, sys, json, urllib.parse
c = sqlite3.connect('file:' + urllib.parse.quote(sys.argv[1]) + '?mode=ro', uri=True)
c.row_factory = sqlite3.Row
print(json.dumps([dict(r) for r in c.execute(${JSON.stringify(QUERY)})]))`

// Built-in prices: input, output, cache read, cache write (1-hour). The first row that
// matches a model id wins, so a release sits above its family.
type Price = readonly [input: number, output: number, cacheRead: number, cacheWrite: number]
const BUILTIN: readonly (readonly [RegExp, Price])[] = [
  [/(fable|mythos)-5-2/, [8, 40, 0.2, 16]],
  [/(fable|mythos)-5-1/, [10, 50, 0.25, 20]],
  [/fable|mythos/, [10, 50, 1, 20]],
  [/opus-5-5/, [4, 20, 0.2, 8]],
  [/opus/, [5, 25, 0.5, 10]],
  [/sonnet-5-5/, [2, 10, 0.1, 4]],
  [/sonnet-5/, [2, 10, 0.2, 4]],
  [/sonnet/, [3, 15, 0.3, 6]],
  [/haiku-5-5/, [0.1, 0.5, 0.01, 0.2]],
  [/haiku/, [1, 5, 0.1, 2]],
]
const DEFAULT_PRICE: Price = [4, 20, 0.2, 8]

// Haiku 5.5 is priced by prompt length: a request whose prompt (input, cache reads and
// cache writes together) is over 100,000 tokens pays these prices instead. Applies to
// telemetry rates and built-in rates alike.
const HAIKU_LONG_PROMPT = 100_000
const HAIKU_LONG: Price = [0.5, 2.5, 0.05, 1]

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

function parseText(text: string): Rate[] | null {
  try {
    return parseRows(text.trim() ? JSON.parse(text) : [])
  } catch {
    return null
  }
}

function parseRows(raw: unknown): Rate[] | null {
  if (!Array.isArray(raw)) return null
  const rates: Rate[] = []
  for (const r of raw as Record<string, unknown>[]) {
    const [i, o, cr, cw, from] = [num(r?.in_usd), num(r?.out_usd), num(r?.cache_r_usd), num(r?.cache_w_usd), num(r?.effective_from)]
    if (typeof r?.model_prefix !== 'string' || !r.model_prefix || i === null || o === null || cr === null || cw === null || from === null) continue
    rates.push({
      prefix: r.model_prefix.toLowerCase(),
      version: typeof r.model_version === 'string' ? r.model_version : '',
      in: i,
      out: o,
      cacheR: cr,
      cacheW: cw,
      cacheW1h: num(r.cache_w_1h_usd),
      effectiveFrom: from,
    })
  }
  return rates
}

// Per (prefix, version) the row with the latest effective_from not after `nowSec`.
export function pickRates(rows: readonly Rate[], nowSec: number): Rate[] {
  const best = new Map<string, Rate>()
  for (const r of rows) {
    if (r.effectiveFrom > nowSec) continue
    const k = `${r.prefix}\u0000${r.version}`
    const cur = best.get(k)
    if (!cur || r.effectiveFrom > cur.effectiveFrom) best.set(k, r)
  }
  return [...best.values()]
}

// `est. (rates 2026-11-20)` from the newest row in use; `est. (seed rates)` when every row is a seed row.
export function labelOf(rates: readonly Rate[]): string {
  const newest = Math.max(0, ...rates.map(r => r.effectiveFrom))
  if (!rates.length) return BUILTIN_LABEL
  if (newest === 0) return SEED_LABEL
  return `est. (rates ${new Date(newest * 1000).toISOString().slice(0, 10)})`
}

async function readDb(
  $: EngineInterface,
  db: string,
): Promise<Rate[] | null> {
  const argvs: string[][] = [
    ['sqlite3', '-readonly', '-json', db, QUERY],
    ['python3', '-I', '-c', PY, db],
  ]
  for (const argv of argvs) {
    try {
      const out = await $.process.run(argv, { timeoutMs: READ_MS })
      if (out.exitCode !== 0) continue
      const rows = parseText(out.stdout)
      if (rows) return rows
    } catch {
      // a timeout, or no process API (it is CLI only): try the next reader, then the built-in rates
    }
  }
  return null
}

async function dbPath($: EngineInterface): Promise<string | null> {
  const set = await $.env.get('TOKEN_TELEMETRY_DB')
  if (set) return set
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
  return home ? `${home.replace(/[\\/]+$/, '')}/.claude/telemetry/usage.db` : null
}

// Rates from the telemetry table, read at most once a day (the rows are kept in the
// plugin's store). Resolves with the built-in label and no rates when the table cannot
// be read: callers price from the built-in table then. Never rejects. Callers must not
// await it on a startup path: a busy database holds it for the read timeout.
export async function loadRates($: EngineInterface): Promise<{ rates: Rate[]; label: string }> {
  try {
    return await readRates($)
  } catch {
    return { rates: [], label: BUILTIN_LABEL }
  }
}

async function readRates($: EngineInterface): Promise<{ rates: Rate[]; label: string }> {
  const nowMs = await $.clock.now()
  const nowSec = Math.floor(nowMs / 1000)
  const cached = (await $.store.get(CACHE_KEY).catch(() => undefined)) as { shape?: string; fetchedAt?: number; rows?: unknown } | undefined
  if (cached?.shape === SHAPE && typeof cached.fetchedAt === 'number' && nowMs - cached.fetchedAt < DAY_MS && nowMs >= cached.fetchedAt) {
    const rates = pickRates(parseRows(cached.rows) ?? [], nowSec)
    if (rates.length) return { rates, label: labelOf(rates) }
  }
  const path = await dbPath($)
  const rows = path ? await readDb($, path) : null
  const rates = rows ? pickRates(rows, nowSec) : []
  if (!rows || !rates.length) return { rates: [], label: BUILTIN_LABEL }
  await $.store.set(CACHE_KEY, { shape: SHAPE, fetchedAt: nowMs, rows: rows.map(fromRate) }).catch(() => undefined) // not cached: read again next time
  return { rates, label: labelOf(rates) }
}

// The store keeps rows in the table's own column names.
const fromRate = (r: Rate) => ({
  model_prefix: r.prefix,
  model_version: r.version,
  in_usd: r.in,
  out_usd: r.out,
  cache_r_usd: r.cacheR,
  cache_w_usd: r.cacheW,
  cache_w_1h_usd: r.cacheW1h,
  effective_from: r.effectiveFrom,
})

// Longest matching prefix wins; among equal prefixes the newest row.
function rateFor(model: string, rates: readonly Rate[]): Rate | undefined {
  const id = model.toLowerCase()
  let best: Rate | undefined
  for (const r of rates) {
    if (!id.startsWith(r.prefix)) continue
    if (!best || r.prefix.length > best.prefix.length || (r.prefix.length === best.prefix.length && r.effectiveFrom > best.effectiveFrom)) best = r
  }
  return best
}

// What the pane writes next to a cost for `model`: the table's label when a table row
// prices it, else the built-in label (the model is priced from the built-in table).
export const rateLabelFor = (model: string, rates: readonly Rate[], label: string): string =>
  rateFor(model, rates) ? label : BUILTIN_LABEL

export function priceOf(model: string, prompt: number, rates: readonly Rate[]): Price {
  const id = model.toLowerCase()
  if (prompt > HAIKU_LONG_PROMPT && /haiku-5-5/.test(id)) return HAIKU_LONG
  const r = rateFor(id, rates)
  if (r) return [r.in, r.out, r.cacheR, r.cacheW1h ?? r.cacheW]
  return BUILTIN.find(([re]) => re.test(id))?.[1] ?? DEFAULT_PRICE
}

// `isRequest` says the usage is one model request, which is what a prompt-length price
// is set by; a turn's sum is priced at the model's ordinary prices.
export const costOf = (model: string, u: Usage, isRequest: boolean, rates: readonly Rate[]): number => {
  const prompt = isRequest ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : 0
  const [i, o, r, w] = priceOf(model, prompt, rates)
  return ((u.input_tokens || 0) * i + (u.output_tokens || 0) * o + (u.cache_read_input_tokens || 0) * r + (u.cache_creation_input_tokens || 0) * w) / 1e6
}

// The label for a total over `models`: the table's when it prices every one of them,
// else the built-in label, so a figure that includes a built-in-priced run never claims table rates.
export const totalLabel = (models: readonly string[], rates: readonly Rate[], label: string): string =>
  models.every(m => rateLabelFor(m, rates, label) === label) ? label : BUILTIN_LABEL
