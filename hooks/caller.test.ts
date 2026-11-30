import { expect, test } from 'claude-code/testing'

const PLUGIN = 'marvin-progress'
const PROGRESS = 'mcp__marvin-progress__progress'
const band = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns: 100, scroll: { offset: 0, bodyRows: 4 }, view: {} }

// The flow is the main session's to report: a worker that calls `progress` could
// otherwise rename it, mark it finished or close its tasks.
test('caller: a subagent cannot report the flow', async $ => {
  await $.tool.call({ tool: PROGRESS, epic: 'Ship the thing', tasks: [{ key: 'AOS-1', title: 'One', after: [] }, { key: 'AOS-2', title: 'Two', after: [] }] } as never)

  const hijack = await $.tool.call({ tool: PROGRESS, agentId: 'a1', epic: 'Hijacked', closed: ['AOS-1', 'AOS-2'], finished: true } as never)
  expect(hijack).toMatchObject({ result: 'ignored: only the main session reports the flow' })

  // Nothing moved: the band still draws the same flow.
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'AbovePrompt', props: band })
  const row = String((await ui.find({ type: 'Svg' }))?.props.source)
  expect(row).toContain('Ship the thing')
  expect(row).toContain('0/2')
  expect(row).not.toContain('Hijacked')

  // The main session still can.
  expect(await $.tool.call({ tool: PROGRESS, closed: ['AOS-1'] } as never)).toMatchObject({ result: 'ok: 1/2' })
})

test('caller: a subagent cannot start a flow either', async $ => {
  const started = await $.tool.call({ tool: PROGRESS, agentId: 'a1', epic: 'Hijacked', tasks: [{ key: 'X-1', title: 'x', after: [] }] } as never)
  expect(started).toMatchObject({ result: 'ignored: only the main session reports the flow' })
  // The main session's first report starts at its own counts.
  expect(await $.tool.call({ tool: PROGRESS, epic: 'Real flow', tasks: [{ key: 'AOS-1', title: 'One', after: [] }] } as never)).toMatchObject({ result: 'ok: 0/1' })
})
