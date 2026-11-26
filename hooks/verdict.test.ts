import { expect, test } from 'claude-code/testing'

import { parseVerdict } from './verdict'

test('verdict: lines', () => {
  expect(parseVerdict('AOS-12 r1 ok\nVERDICT: PASS\nTRACKER: none')).toBe('PASS')
  expect(parseVerdict('src/a.ts:3 — wrong\nVERDICT: FAIL\n')).toBe('FAIL')
  expect(parseVerdict('VERDICT: NOTES\r\n')).toBe('NOTES')
  expect(parseVerdict('VERDICT: ok')).toBeNull()
  expect(parseVerdict('  VERDICT: PASS')).toBeNull()
  expect(parseVerdict('No verdict line.')).toBeNull()
  // The kit gate wants exactly one; two lines are no verdict.
  expect(parseVerdict('VERDICT: PASS\nVERDICT: FAIL')).toBeNull()
})

// Review Focus 2: a VERDICT line quoted inside a fenced block is not the verdict.
test('verdict: fenced ignored', () => {
  expect(parseVerdict('```\nVERDICT: PASS\n```\nVERDICT: FAIL')).toBe('FAIL')
  expect(parseVerdict('~~~text\nVERDICT: FAIL\n~~~\nVERDICT: PASS')).toBe('PASS')
  expect(parseVerdict('   ```md\nVERDICT: PASS\n   ```')).toBeNull()
})
