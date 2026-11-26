import { expect, test } from 'claude-code/testing'

import { MOD_COSTUMES, MOD_MOTIONS } from './avatar'
import { COSTUMES, GATE_OF, MOTIONS, PERSONAS, RUNGS, STEP_TEXT, VERDICTS } from './kit-contract'
import { FALLBACK_GATE_OF, FALLBACK_PERSONAS, FALLBACK_RUNGS, GATES } from './runpath'
import { STEP_FALLBACK, obeysContract } from './step'
import { ALL_VALUES, GATE_VALUES } from './verdict'

// The drift guard: every value the mod uses from marvin's contract is derived from the
// vendored copy (kit-contract.ts), never retyped. A kit change copied in that the mod does
// not follow (a new verdict value, a gate with no values) fails here.

test('kit contract: personas, rungs and gates', () => {
  expect(FALLBACK_PERSONAS).toEqual(PERSONAS)
  expect(FALLBACK_RUNGS).toEqual(RUNGS)
  expect(FALLBACK_GATE_OF).toEqual(GATE_OF)
  expect(Object.keys(GATE_OF)).toEqual([...PERSONAS])
  expect(GATES).toEqual(['build', 'validate-completion', 'validate-security', 'validate-visual', 'document'])
  expect([...new Set(Object.values(GATE_OF).filter(g => g !== null))]).toEqual([...GATES])
})

test('kit contract: costumes, motions and the step text', () => {
  expect(MOD_COSTUMES).toEqual(COSTUMES)
  expect(MOD_MOTIONS).toEqual(MOTIONS)
  expect(STEP_FALLBACK).toBe(STEP_TEXT)
  expect(obeysContract(STEP_TEXT)).toBe(true)
})

test('kit contract: verdict values per gate', () => {
  // Each validator persona's values, under its gate, exactly as the contract lists them.
  const expected = Object.fromEntries(Object.entries(VERDICTS).map(([persona, values]) => [GATE_OF[persona], [...values]]))
  expect(GATE_VALUES).toEqual(expected)
  expect(Object.keys(GATE_VALUES).every(g => g.startsWith('validate-'))).toBe(true)
  expect(ALL_VALUES).toEqual([...new Set(Object.values(VERDICTS).flat())])
})
