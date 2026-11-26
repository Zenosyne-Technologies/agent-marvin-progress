import { expect, test } from 'claude-code/testing'

import { FALLBACK_PERSONAS, FALLBACK_RUNGS, gateOf, knownLists, parseRunPath } from './runpath'

const PERSONAS = FALLBACK_PERSONAS.map(p => p.replace(/^marvin:/, ''))
const RUNGS = FALLBACK_RUNGS
const S = '20261126T000000Z-0b6f2d1e-aaaa-bbbb-cccc-0123456789ab'

const parse = (prompt: string, type: string) => parseRunPath(prompt, type, PERSONAS, RUNGS)

test('runpath: plain', () => {
  expect(parse(`Run report: .marvin/runs/S/AOS-12/20261126T010203Z-developer.md`, 'marvin:developer')).toEqual({ key: 'AOS-12', persona: 'developer' })
  expect(parse(`write \`.marvin/runs/${S}/adhoc/20261126T010203Z-ponytail.md\``, 'marvin:ponytail')).toEqual({ key: 'adhoc', persona: 'ponytail' })
})

test('runpath: rung+attempt+slice', () => {
  const ref = parse(`.marvin/runs/S/AOS-12/20261126T010203Z-escalation-small-xhigh-small-xhigh-a3-piece-2.md`, 'marvin:escalation-small-xhigh')
  expect(ref).toEqual({ key: 'AOS-12', persona: 'escalation-small-xhigh', rung: 'small-xhigh', attempt: 3, slice: 'piece-2' })
  // The longest persona wins: `developer-small` is not `developer` with a slice `small`.
  expect(parse(`.marvin/runs/S/AOS-7/20261126T010203Z-developer-small-a2.md`, 'marvin:developer-small')).toEqual({ key: 'AOS-7', persona: 'developer-small', attempt: 2 })
  expect(parse(`.marvin/runs/S/AOS-7/20261126T010203Z-developer-small-a2.md`, 'marvin:developer')).toBeNull()
})

// Review Focus 1: a validator's brief names the builder's report and the ledger to read
// (absolute, briefing.md item 11) beside its own write path (repo-relative).
test('runpath: own among many', () => {
  const brief = [
    'Validate AOS-12.',
    `Read the builder's report: /Users/someone/repo/.marvin/runs/${S}/AOS-12/20261126T010203Z-developer-a1.md`,
    `Ledger: /Users/someone/repo/.marvin/runs/${S}/AOS-12/ledger.md`,
    `An earlier relative mention: .marvin/runs/${S}/AOS-12/20261126T010203Z-developer-a1.md`,
    `Write your report to .marvin/runs/${S}/AOS-12/20261126T020304Z-validator-completion-a1.md`,
  ].join('\n')
  expect(parse(brief, 'marvin:validator-completion')).toEqual({ key: 'AOS-12', persona: 'validator-completion', attempt: 1 })
  // The same brief handed to a builder links to the builder's own path, never the validator's.
  expect(parse(brief, 'marvin:developer')).toEqual({ key: 'AOS-12', persona: 'developer', attempt: 1 })
})

test('runpath: absolute ignored', () => {
  expect(parse(`/Users/someone/repo/.marvin/runs/S/AOS-12/20261126T010203Z-developer.md`, 'marvin:developer')).toBeNull()
  expect(parse(`~/repo/.marvin/runs/S/AOS-12/20261126T010203Z-developer.md`, 'marvin:developer')).toBeNull()
})

test('runpath: newline skipped', () => {
  expect(parse(`.marvin/runs/S/AOS-12/20261126T010203Z-developer\n.md`, 'marvin:developer')).toBeNull()
  expect(parse(`.marvin/runs/S/AOS-12\n/20261126T010203Z-developer.md`, 'marvin:developer')).toBeNull()
  // A broken path is skipped, a clean one after it still links.
  expect(parse(`.marvin/runs/S/AOS-1/2026\n1126T010203Z-developer.md then .marvin/runs/S/AOS-2/20261126T010203Z-developer.md`, 'marvin:developer')).toEqual({ key: 'AOS-2', persona: 'developer' })
})

test('runpath: none', () => {
  expect(parse('No path in this brief at all.', 'marvin:developer')).toBeNull()
  expect(parse(`.marvin/runs/S/AOS-12/20261126T010203Z-developer.mdx`, 'marvin:developer')).toBeNull()
  // A non-Marvin subagent never links.
  expect(parse(`.marvin/runs/S/AOS-12/20261126T010203Z-developer.md`, 'general-purpose')).toBeNull()
})

test('runpath: lists and gates from the registry, else the contract copies', () => {
  const reg = {
    version: '1', profile: 'opus', costumes: [], motions: [], step_text: '',
    personas: [{ name: 'marvin:developer-nano', tier: 'micro', model: 'm', effort: 'low', gate: 'build' }],
    rungs: ['tiny'],
  } as never
  expect(knownLists(reg)).toEqual({ personas: ['developer-nano'], rungs: ['tiny'] })
  expect(knownLists(null).rungs).toEqual([...FALLBACK_RUNGS])
  expect(gateOf('developer-nano', reg)).toBe('build')
  expect(gateOf('marvin:validator-security', null)).toBe('validate-security')
  expect(gateOf('marvin:researcher', null)).toBeNull()
  expect(gateOf('marvin:nobody', null)).toBeNull()
})
