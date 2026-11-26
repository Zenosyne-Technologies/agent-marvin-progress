// A validator's verdict is its reserved `VERDICT:` line (validation-agent.md owns it), read
// exactly as the kit's SubagentStop gate counts it (scripts/marvin-subagent-gate.sh): lines
// between ``` / ~~~ fences are skipped, trailing blanks and CR are ignored, and there must be
// exactly one `VERDICT:` line, strictly `VERDICT: PASS|FAIL|NOTES`. Anything else is no verdict.

export type VerdictValue = 'PASS' | 'FAIL' | 'NOTES'

const STRICT = /^VERDICT: (PASS|FAIL|NOTES)$/

export function parseVerdict(text: string): VerdictValue | null {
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
    value = m ? (m[1] as VerdictValue) : null
  }
  return seen === 1 ? value : null
}
