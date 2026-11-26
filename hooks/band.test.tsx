import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const PROGRESS = 'mcp__marvin-progress__progress'
const SURFACES = ['terminal', 'desktop'] as const
const band = (bodyColumns: number) =>
  ({ component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns, scroll: { offset: 0, bodyRows: 9 }, view: {} } }) as const

// A stand-in for marvin's open-questions band, as progress-panel.md's shared-band rule
// has it draw: `[next][mine]`, its segment in a box that never shrinks. `prepend` seats it
// above this mod in the chain, `append` below (where marvin, our dependency, sits). An
// inline plugin is loaded on its own, so each variant is written out whole.
const questionsBelow = {
  name: 'questions-stub',
  tier: 'append',
  register(on: On) {
    on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
      const drawn = await next(e)
      const beneath = drawn && typeof drawn === 'object' && (drawn as { type?: string }).type !== 'engine' ? drawn : null
      const { Box, Button } = $.ui.resolve(e)
      return (
        <Box flexDirection="row">
          {beneath === null ? null : <Box flexShrink={1}>{beneath}</Box>}
          <Box key="questions-segment" flexShrink={0}>
            <Button key="questions-band" label="❓ 2 open questions" plain onPress={() => undefined} />
          </Box>
        </Box>
      )
    })
  },
} as const
const questionsAbove = { ...questionsBelow, tier: 'prepend' } as const
const questionsNone = {
  name: 'questions-stub',
  tier: 'append',
  register(on: On) {
    on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => next(e))
  },
} as const

async function session($: Engine, on: On): Promise<void> {
  mock.clock(on, { now: Date.parse('2026-11-26T02:00:00Z') })
  mock.env(on, { LANG: 'en_US.UTF-8' })
  on('settings.read', async () => ({ value: {} }) as never)
  on('session.start', async () => ({ cwd: '/repo' }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.register', () => ({ value: undefined }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('session.repo', () => ({ value: null }) as never)
  on('session.cwd', () => ({ value: '/repo' }) as never)
  // 2.1.318's test kit has no bottom for ui.render: answer as Claude Code does, with its own node.
  on('ui.render', () => ({ type: 'engine', ref: 0 }) as never)
  await $.session.start({ source: 'startup', cwd: '/repo', surface: 'terminal', isInteractive: true } as never)
}

const report = ($: Engine) =>
  $.tool.call({
    tool: PROGRESS,
    milestone: 'Milestone Nine',
    epic: 'Progress panel epic',
    tasks: [
      { key: 'AOS-1', title: 'One', after: [] },
      { key: 'AOS-2', title: 'Two', after: [] },
      { key: 'AOS-3', title: 'Three', after: [] },
    ],
    closed: ['AOS-1'],
  } as never)

type El = { type?: string; props?: Record<string, unknown>; children?: unknown[] }

// Every string the drawing holds, in order: texts, button labels and Svg sources.
const flat = (node: unknown): string => {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  const el = node as El
  const own = el.type === 'Button' ? String(el.props?.label ?? '') : el.type === 'Svg' ? String(el.props?.source ?? '') : ''
  return own + (el.children ?? []).map(flat).join(el.type === 'Box' ? ' ' : '')
}

const hasEngine = (node: unknown): boolean => {
  if (!node || typeof node !== 'object') return false
  const el = node as El
  return el.type === 'engine' || (el.children ?? []).some(hasEngine)
}

const mount = async ($: Engine, surface: (typeof SURFACES)[number], cols: number): Promise<El> => {
  const ui = await $.ui.mount({ plugin: 'marvin-progress', surface, ...band(cols) })
  const tree = (await ui.drawn()) as El
  await ui.unmount()
  return tree
}

test('terminal: the row draws the titles, bar and label as text, not an Svg', async ($, on) => {
  await session($, on)
  await report($)
  const ui = await $.ui.mount({ plugin: 'marvin-progress', surface: 'terminal', ...band(120) })
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(0)
  expect(await ui.find({ type: 'Text', text: /Milestone Nine · Progress panel epic/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^1\/3$/ })).toBeDefined()
  expect((await ui.find({ key: 'marvin-agents' }))?.props.label).toBe('×2')
})

test('desktop: the row is still one Svg', async ($, on) => {
  await session($, on)
  await report($)
  const ui = await $.ui.mount({ plugin: 'marvin-progress', surface: 'desktop', ...band(120) })
  const svgs = await ui.findAll({ type: 'Svg' })
  expect(svgs).toHaveLength(1)
  expect(String(svgs[0]?.props.source)).toContain('Milestone Nine · Progress panel epic')
  expect(await ui.findAll({ type: 'Text', text: /Milestone Nine/ })).toHaveLength(0)
})

// Review Focus 3: at 40 columns the questions segment beneath is never cut; this mod's
// own segment narrows instead, dropping the epic title, then the milestone.
test('band: narrow keeps questions', { plugins: [questionsBelow] }, async ($, on) => {
  await session($, on)
  await report($)
  for (const surface of SURFACES) {
    const wide = flat(await mount($, surface, 160))
    expect(wide).toContain('Progress panel epic')
    expect(wide).toContain('❓ 2')
    const narrow = await mount($, surface, 40)
    const text = flat(narrow)
    expect(text).toContain('❓ 2')
    expect(text).not.toContain('Progress panel epic')
    expect(text).not.toContain('Milestone Nine')
    expect(text).toContain('×2')
    // One row: the questions box sits beside this mod's segment and never shrinks.
    expect(narrow.props?.flexDirection).toBe('row')
    const last = (narrow.children ?? []).at(-1) as El
    expect(last.props?.flexShrink).toBe(0)
    expect(flat(last)).toContain('❓ 2')
  }
})

// The narrowing order: the epic title goes first, the milestone after it.
test('band: narrowing drops the epic before the milestone', { plugins: [questionsBelow] }, async ($, on) => {
  await session($, on)
  await report($)
  for (const surface of SURFACES) {
    const text = flat(await mount($, surface, 70))
    expect(text).toContain('Milestone Nine')
    expect(text).not.toContain('Progress panel epic')
    expect(text).toContain('1/3')
    expect(text).toContain('❓ 2 open questions')
  }
})

// progress-panel.md: progress first, questions last, whichever side of this mod the sidebar sits on.
const sharedOrder = async ($: Engine, on: On): Promise<void> => {
  await session($, on)
  // Nothing to show: this mod passes the questions row through untouched.
  for (const surface of SURFACES) expect(flat(await mount($, surface, 120))).toBe('❓ 2 open questions')
  await report($)
  for (const surface of SURFACES) {
    const tree = await mount($, surface, 120)
    const text = flat(tree)
    expect(text.indexOf('Milestone Nine')).toBeGreaterThan(-1)
    expect(text.indexOf('Milestone Nine')).toBeLessThan(text.indexOf('❓ 2'))
    expect(tree.props?.flexDirection).toBe('row')
    // Claude Code's own node is dropped, never nested.
    expect(hasEngine(tree)).toBe(false)
  }
}

test('band: shared order', { plugins: [questionsBelow] }, sharedOrder)
test('band: shared order, sidebar seated above', { plugins: [questionsAbove] }, sharedOrder)

test('band: shared order, no questions open', { plugins: [questionsNone] }, async ($, on) => {
  await session($, on)
  for (const surface of SURFACES) expect(await mount($, surface, 120)).toEqual({ type: 'engine', ref: 0 })
  await report($)
  for (const surface of SURFACES) {
    const tree = await mount($, surface, 120)
    expect(flat(tree)).toContain('Milestone Nine')
    expect(hasEngine(tree)).toBe(false)
  }
})
