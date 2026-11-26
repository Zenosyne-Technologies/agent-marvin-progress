import { expect, mock, test } from 'claude-code/testing'

import { plannedModel, readRegistry, tierOf } from './registry'

const persona = (name: string, tier: string, model: string, effort: string) => ({ name, tier, model, effort, gate: null })
const REG = {
  version: '1',
  profile: 'test',
  personas: [
    persona('marvin:validator-security', 'heavy', 'Opus 5.5', 'medium'),
    persona('marvin:escalation-xhigh', 'ladder', 'Opus 5.5', 'xhigh'),
    persona('marvin:developer-small', 'small', 'Sonnet 5.5', 'high'),
  ],
  rungs: [],
  costumes: [],
  motions: [],
  step_text: '',
}

// The mod cannot write marvin's state and a test's `$` carries no `state` noun:
// a stand-in `$` answers `$.state.get` as marvin's module would (version 0 = nothing published).
const as$ = (value: unknown, version = 1) => ({ state: { get: async () => ({ value, version }) } }) as never
const seed = (value: unknown) => as$(value)

test('tier: registry', async () => {
  const reg = await readRegistry(seed(REG))
  expect(reg?.personas).toHaveLength(3)
  expect(tierOf('marvin:validator-security', 'claude-opus-5-5', reg)).toBe('heavy')
  expect(plannedModel('marvin:validator-security', reg)).toBe('Opus 5.5 · medium')
  expect(plannedModel('marvin:nobody', reg)).toBe('')
})

test('tier: ladder', async () => {
  const reg = await readRegistry(seed(REG))
  expect(tierOf('marvin:escalation-xhigh', 'claude-opus-5-5', reg)).toBe('ladder')
})

test('tier: no registry', async () => {
  // marvin published nothing: version 0, no value.
  const reg = await readRegistry(as$(undefined, 0))
  expect(reg).toBeNull()
  expect(tierOf('general-purpose', 'claude-sonnet-5-5', reg)).toBe('small')
  expect(tierOf('general-purpose', 'claude-fable-5-2', reg)).toBe('ladder')
  expect(tierOf('general-purpose', 'claude-Opus-5-5', reg)).toBe('heavy')
  expect(tierOf('general-purpose', 'claude-haiku-5-5', reg)).toBe('micro')
  expect(plannedModel('marvin:developer', reg)).toBe('')
})

test('tier: unknown', async () => {
  const reg = await readRegistry(seed(REG))
  expect(tierOf('general-purpose', 'gpt-5', reg)).toBe('other')
  expect(tierOf('general-purpose', 'gpt-5', null)).toBe('other')
})

test('tier: malformed registry reads as none', async () => {
  expect(await readRegistry(seed({ personas: 'nope' }))).toBeNull()
  expect(await readRegistry(seed(null))).toBeNull()
  expect(await readRegistry({ state: { get: async () => { throw new Error('x') } } } as never)).toBeNull()
})

// marvin publishes below this mod, after its session.start: a spawn must still see it.
test('tier: registry published after session start reaches the panel', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  let published = false
  // Only marvin's value is faked; every other read goes down to the kit's own state.
  on('state.get', ((_$: unknown, e: { plugin: string }, next: (e: unknown) => unknown) => (e.plugin === 'marvin' ? { value: { value: published ? REG : undefined, version: published ? 1 : 0 } } : next(e))) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'a1' }))
  published = true
  await $.agent.spawn({ tool_use_id: 't1', prompt: 'p', description: 'Audit', subagentType: 'marvin:escalation-xhigh', provider: 'engine', parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
  const ui = await $.ui.mount({ plugin: 'marvin-progress', surface: 'terminal', component: 'Pane', requestId: 'marvin-agents', props: { title: '', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } })
  expect(await ui.find({ type: 'Text', text: /ladder · Opus 5\.5/ })).toBeTruthy()
})

// A persona published without an effort (or with one that is not a string) draws its model alone.
test('tier: planned model never draws undefined', async () => {
  const reg = await readRegistry(seed({ ...REG, personas: [{ name: 'marvin:developer', tier: 'heavy', model: 'Opus 5.5', gate: 'build' }, { ...persona('marvin:ponytail', 'micro', 'Haiku 5.5', ''), effort: 7 }] }))
  expect(plannedModel('marvin:developer', reg)).toBe('Opus 5.5')
  expect(plannedModel('marvin:ponytail', reg)).toBe('Haiku 5.5')
  expect(plannedModel('marvin:developer', { ...REG, personas: [{ ...persona('marvin:developer', 'heavy', 'Opus 5.5', 'x'), effort: undefined }] } as never)).toBe('Opus 5.5')
})
