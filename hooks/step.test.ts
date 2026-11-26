import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { STEP_FALLBACK, STEP_TOOL, obeysContract, stepTextOf, withStep } from './step'

const REG = (step_text: unknown) => ({ version: '1', profile: 'test', personas: [], rungs: [], costumes: [], motions: [], step_text })

// Records the prompt each spawn reaches the engine with; marvin's value is faked on `state.get`.
const setup = (on: On, registry: unknown) => {
  mock.clock(on)
  mock.store(on)
  on('state.get', ((_$: unknown, e: { plugin: string }, next: (e: unknown) => unknown) => (e.plugin === 'marvin' ? { value: { value: registry, version: registry === undefined ? 0 : 1 } } : next(e))) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const prompts: string[] = []
  on('agent.spawn', ((_$: unknown, e: { prompt: string }) => {
    prompts.push(e.prompt)
    return { model: 'claude-opus-5-5', agentId: `a${prompts.length}` }
  }) as never)
  return prompts
}
const spawn = ($: Engine, subagentType: string, prompt: string) =>
  $.agent.spawn({ tool_use_id: `t-${subagentType}`, prompt, description: 'work', subagentType, provider: 'engine', parentModel: 'claude-opus-5-5', background: false, fork: false } as never)

test('step: appended', async ($, on) => {
  const prompts = setup(on, REG(STEP_FALLBACK))
  for (const type of ['marvin:developer', 'marvin:validator-security', 'marvin:ponytail']) await spawn($, type, 'Do it.')
  expect(prompts).toEqual(Array(3).fill(`Do it.\n\n${STEP_FALLBACK}`))
})

test('step: not appended to non-marvin subagents', async ($, on) => {
  const prompts = setup(on, REG(STEP_FALLBACK))
  await spawn($, 'general-purpose', 'Do it.')
  expect(prompts).toEqual(['Do it.'])
})

test('step: idempotent', async ($, on) => {
  const prompts = setup(on, REG(STEP_FALLBACK))
  const named = `Do it. Report with ${STEP_TOOL} as you go.`
  await spawn($, 'marvin:developer', named)
  expect(prompts).toEqual([named])
  expect(withStep(named, null)).toBe(named)
})

test('step: registry text wins', async ($, on) => {
  const prompts = setup(on, REG('Report steps with `mcp__marvin-progress__step`, nothing else.'))
  await spawn($, 'marvin:developer', 'Do it.')
  expect(prompts).toEqual(['Do it.\n\nReport steps with `mcp__marvin-progress__step`, nothing else.'])
})

test('step: no registry falls back to the built-in text', async ($, on) => {
  const prompts = setup(on, undefined)
  await spawn($, 'marvin:developer', 'Do it.')
  expect(prompts).toEqual([`Do it.\n\n${STEP_FALLBACK}`])
})

test('step: built-in text obeys the contract', () => {
  expect(obeysContract(STEP_FALLBACK)).toBe(true)
  expect(STEP_FALLBACK).toContain(STEP_TOOL)
  expect(obeysContract('Note.\nVERDICT: pass')).toBe(false)
  expect(obeysContract('see .marvin/runs/x/y.md')).toBe(false)
})

test('step: a registry text that breaks the contract is refused', async ($, on) => {
  for (const bad of ['Step now.\nTRACKER: AOS-1', 'Write to .marvin/runs/s/k/r.md', 'WORKTREE: x', '', '   ', 7]) {
    expect(stepTextOf(REG(bad) as never)).toBe(STEP_FALLBACK)
  }
  const prompts = setup(on, REG('GUARDRAILS: none'))
  await spawn($, 'marvin:developer', 'Do it.')
  expect(prompts).toEqual([`Do it.\n\n${STEP_FALLBACK}`])
})
