// A validator's verdict is its reserved `VERDICT:` line (validation-agent.md owns it), read
// exactly as the kit's SubagentStop gate counts it (scripts/marvin-subagent-gate.sh): lines
// between ``` / ~~~ fences are skipped, trailing blanks and CR are ignored, and there must be
// exactly one `VERDICT:` line, strictly one of the gate's own values: PASS|FAIL for the
// completion and security validators, PASS|NOTES for the visual one (advisory, it never
// fails a task). Anything else is no verdict. With no gate given, any of the three is read.

import type { Gate } from 'marvin'

import { GATE_OF, VERDICTS } from './kit-contract'

export type VerdictValue = 'PASS' | 'FAIL' | 'NOTES'

const KNOWN: readonly string[] = ['PASS', 'FAIL', 'NOTES'] satisfies VerdictValue[]
const isValue = (v: string): v is VerdictValue => KNOWN.includes(v)

/** Each validator gate's values, from the kit contract: VERDICTS per persona, keyed by GATE_OF's gate. */
export const GATE_VALUES: Partial<Record<Gate, readonly VerdictValue[]>> = Object.fromEntries(
  Object.entries(VERDICTS).flatMap(([persona, values]) => {
    const gate = GATE_OF[persona]
    return gate ? [[gate, values.filter(isValue)]] : []
  }),
)

/** Every value any validator may give, each once. */
export const ALL_VALUES: readonly VerdictValue[] = [...new Set(Object.values(GATE_VALUES).flat())]

const STRICT = /^VERDICT: ([A-Z]+)$/

export function parseVerdict(text: string, gate?: Gate | null): VerdictValue | null {
  const allowed: readonly VerdictValue[] = (gate ? GATE_VALUES[gate] : undefined) ?? ALL_VALUES
  let isFenced = false
  let seen = 0
  let value: VerdictValue | null = null
  for (const raw of text.split('\n')) {
    if (/^[ \t]*(```|~~~)/.test(raw)) {
      isFenced = !isFenced
      continue
    }
    if (isFenced || !raw.startsWith('VERDICT:')) continue
    seen++
    const m = STRICT.exec(raw.replace(/[ \t\r]+$/, ''))
    const v = m?.[1]
    value = v && isValue(v) && allowed.includes(v) ? v : null
  }
  return seen === 1 ? value : null
}
