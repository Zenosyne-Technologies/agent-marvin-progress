import { expect, mock, test } from 'claude-code/testing'

const PLUGIN = 'marvin-progress'
const PROGRESS = 'mcp__marvin-progress__progress'

const band = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns: 100, scroll: { offset: 0, bodyRows: 4 }, view: {} }
const pane = { title: '', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as const

const plan = {
  tool: PROGRESS,
  milestone: 'M1',
  epic: 'Ship the thing',
  tasks: [
    { key: 'AOS-1', title: 'Write the parser', size: 'm', persona: 'marvin:developer', after: [] },
    { key: 'AOS-2', title: 'Wire the CLI', size: 's', after: ['AOS-1'] },
  ],
} as const

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the band shows what the flow reports`, async ($, on) => {
    // Reporting a plan opens the panel by itself, once per flow.
    const opened: string[] = []
    on('ui.open', (_$, e) => {
      opened.push(e.id)
      return { value: { isPlaced: true } }
    })

    expect(await $.tool.call(plan as never)).toMatchObject({ result: 'ok: 0/2' })

    const ui = await $.ui.mount({ plugin: PLUGIN, surface, component: 'AbovePrompt', props: band })
    // Two planned tasks, none started: the crew button counts both.
    expect((await ui.find({ key: 'marvin-agents' }))?.props.label).toBe('×2')

    expect(await $.tool.call({ tool: PROGRESS, closed: ['AOS-1'] } as never)).toMatchObject({ result: 'ok: 1/2' })
    expect(opened).toEqual(['marvin-agents'])
    expect(await $.tool.call({ tool: PROGRESS, finished: true } as never)).toMatchObject({ result: 'ok: Done' })
  })

  test(`${surface}: the pane lists planned tasks with their persona and blockers`, async ($, on) => {
    on('ui.open', () => ({ value: { isPlaced: true } }))
    await $.tool.call(plan as never)
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, component: 'Pane', requestId: 'marvin-agents', props: pane })
    expect(await ui.find({ text: /Planned · 2/ })).toBeDefined()
    const drawn = JSON.stringify(await ui.drawn())
    expect(drawn).toContain('AOS-1')
    expect(drawn).toContain('Write the parser')
    expect(drawn).toContain('after AOS-1')
  })

  // The schema is advice to the model: a call outside it must still draw.
  test(`${surface}: input outside the tool's schema cannot break the drawing`, async ($, on) => {
    on('ui.open', () => ({ value: { isPlaced: true } }))
    const tasks = [
      { key: 'K-1', title: 'Odd one', persona: '__proto__', after: ['constructor'] },
      { key: '../../x', title: 'Odd two', size: 'huge', after: 'nope' },
      { title: 'No key' },
      ...Array.from({ length: 500 }, (_, i) => ({ key: `T-${i}`, title: `Task ${i}`, after: [] })),
    ]
    const reported = await $.tool.call({ tool: PROGRESS, epic: 'Odd input', tasks, closed: 'nope' } as never)
    expect(reported).toMatchObject({ result: 'ok: 0/200' })

    const bar = await $.ui.mount({ plugin: PLUGIN, surface, component: 'AbovePrompt', props: band })
    expect((await bar.find({ key: 'marvin-agents' }))?.props.label).toBe('×200')

    const ui = await $.ui.mount({ plugin: PLUGIN, surface, component: 'Pane', requestId: 'marvin-agents', props: pane })
    expect(await ui.find({ text: /Planned · 200/ })).toBeDefined()
    const drawn = JSON.stringify(await ui.drawn())
    expect(drawn).not.toContain('native code')
    expect(drawn).not.toContain('[object')
    expect(drawn).not.toContain('../../x')
  })

  test(`${surface}: a new epic is a new flow`, async ($, on) => {
    on('ui.open', () => ({ value: { isPlaced: true } }))
    await $.tool.call(plan as never)
    expect(await $.tool.call({ tool: PROGRESS, closed: ['AOS-1'] } as never)).toMatchObject({ result: 'ok: 1/2' })
    // Repeating the epic keeps the counters.
    expect(await $.tool.call({ tool: PROGRESS, epic: 'Ship the thing' } as never)).toMatchObject({ result: 'ok: 1/2' })
    const next = await $.tool.call({ tool: PROGRESS, epic: 'Another epic', tasks: [{ key: 'AOS-9', title: 'Nine', after: [] }] } as never)
    expect(next).toMatchObject({ result: 'ok: 0/1' })
  })
}

// Both tools sit in the tool list itself, never behind ToolSearch: the kit tells the
// orchestrator to call `progress` only when it is listed, and workers never look for `step`.
test('tools: progress and step are not deferred', async ($, on) => {
  const registered: { name: string; isDeferred?: boolean }[] = []
  on('tool.register', ((_$: unknown, e: { name: string; isDeferred?: boolean }) => {
    registered.push(e)
    return { value: {} }
  }) as never)
  mock.clock(on)
  mock.store(on)
  mock.env(on, { LANG: 'en_US.UTF-8' })
  on('settings.read', async () => ({ value: {} }) as never)
  on('session.start', async () => ({ cwd: '/repo' }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('session.repo', () => ({ value: null }) as never)
  on('session.cwd', () => ({ value: '/repo' }) as never)
  await $.session.start({ source: 'startup', cwd: '/repo', surface: 'terminal', isInteractive: true } as never)
  expect(registered.map(r => [r.name, r.isDeferred])).toEqual([
    ['progress', false],
    ['step', false],
  ])
})
