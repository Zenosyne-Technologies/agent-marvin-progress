import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { progressFirst, registerBandOrder } from './band'

const PROGRESS = 'mcp__marvin-progress__progress'
const SURFACES = ['terminal', 'desktop'] as const
const band = (bodyColumns: number) =>
  ({ component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns, scroll: { offset: 0, bodyRows: 9 }, view: {} } }) as const

// A stand-in for marvin's open-questions band, as progress-panel.md's shared-band rule
// has it draw: `[next][mine]`, its segment in a box that never shrinks. It is named
// `marvin` because the 2.1.330+ band orders rows by plugin. `prepend` seats it above this
// mod in the chain, `append` below, `user` beside it in the same tier. An inline plugin is
// loaded on its own, so each variant is written out whole.
const questionsBelow = {
  name: 'marvin',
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
const questionsBeside = { ...questionsBelow, tier: 'user' } as const
const questionsNone = {
  name: 'marvin',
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
  // 2.1.318's test kit has no bottom for ui.render: answer as Claude Code does, with its own node
  // (2.1.330's kit has one, and numbers the node's ref itself).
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

type El = { type?: string; props?: Record<string, unknown>; children?: unknown[]; part?: { plugin?: string } }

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

/**
 * The band's rows by plugin when the engine stacks one row per plugin (2.1.330+: a column
 * Box of rows, each marked `part.plugin`); null for the one shared row of 2.1.318.
 */
const stacked = (tree: El): { plugin: string; tree: El }[] | null => {
  const kids = (tree.children ?? []) as El[]
  if (tree.type !== 'Box' || tree.props?.flexDirection !== 'column' || kids.length === 0) return null
  if (!kids.every(k => k && typeof k === 'object' && typeof k.part?.plugin === 'string')) return null
  return kids.map(k => ({ plugin: k.part!.plugin!, tree: k }))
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

// Review Focus 3: at 40 columns the questions segment is never cut. On one shared row
// (2.1.318) this mod's segment narrows instead, dropping the epic title, then the milestone;
// with a row per plugin (2.1.330+) the questions segment is a row of its own, under this one.
test('band: narrow keeps questions', { plugins: [questionsBelow] }, async ($, on) => {
  await session($, on)
  await report($)
  for (const surface of SURFACES) {
    const wide = flat(await mount($, surface, 160))
    expect(wide).toContain('Progress panel epic')
    expect(wide).toContain('❓ 2')
    const narrow = await mount($, surface, 40)
    const text = flat(narrow)
    expect(text).toContain('❓ 2 open questions')
    expect(text).toContain('×2')
    expect(text.indexOf('×2')).toBeLessThan(text.indexOf('❓ 2'))
    const rows = stacked(narrow)
    if (rows) {
      expect(rows.map(r => r.plugin)).toEqual(['marvin-progress', 'marvin'])
      expect(flat(rows[0]!.tree)).not.toContain('❓')
      expect(flat(rows[1]!.tree)).toBe('❓ 2 open questions')
    } else {
      expect(text).not.toContain('Progress panel epic')
      expect(text).not.toContain('Milestone Nine')
      // One row: the questions box sits beside this mod's segment and never shrinks.
      expect(narrow.props?.flexDirection).toBe('row')
      const last = (narrow.children ?? []).at(-1) as El
      expect(last.props?.flexShrink).toBe(0)
      expect(flat(last)).toContain('❓ 2')
    }
  }
})

// The narrowing order: the epic title goes first, the milestone after it. 49 columns is what
// a 70-column shared row leaves this segment beside `❓ 2 open questions`, and the whole row
// of this mod alone on either engine.
test('band: narrowing drops the epic before the milestone', async ($, on) => {
  await session($, on)
  await report($)
  for (const surface of SURFACES) {
    const text = flat(await mount($, surface, 49))
    expect(text).toContain('Milestone Nine')
    expect(text).not.toContain('Progress panel epic')
    expect(text).toContain('1/3')
  }
})

// progress-panel.md: progress first, questions last, wherever the chain seats the sidebar.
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
    const rows = stacked(tree)
    if (rows) expect(rows.map(r => r.plugin)).toEqual(['marvin-progress', 'marvin'])
    else expect(tree.props?.flexDirection).toBe('row')
    // Claude Code's own node is dropped, never nested.
    expect(hasEngine(tree)).toBe(false)
  }
}

test('band: shared order', { plugins: [questionsBelow] }, sharedOrder)
test('band: shared order, sidebar seated above', { plugins: [questionsAbove] }, sharedOrder)
test('band: shared order, sidebar in the same tier', { plugins: [questionsBeside] }, sharedOrder)

test('band: shared order, no questions open', { plugins: [questionsNone] }, async ($, on) => {
  await session($, on)
  for (const surface of SURFACES) expect(await mount($, surface, 120)).toMatchObject({ type: 'engine' })
  await report($)
  for (const surface of SURFACES) {
    const tree = await mount($, surface, 120)
    expect(flat(tree)).toContain('Milestone Nine')
    expect(hasEngine(tree)).toBe(false)
  }
})

// The 2.1.330+ list order, alone: this mod's row moves to the top, nothing else moves,
// the rows are the ones handed in, and an order already right is the very array.
test('band: progressFirst', () => {
  const [p, m, x, y] = [{ plugin: 'marvin-progress' }, { plugin: 'marvin' }, { plugin: 'x' }, { plugin: 'y' }]
  const out = progressFirst([x, m, y, p])
  expect(out).toEqual([p, x, m, y])
  expect(out[0]).toBe(p)
  expect(out[2]).toBe(m)
  expect(progressFirst([m, p])).toEqual([p, m])
  // Installed from a marketplace the row is `marvin-progress@<marketplace>`; marvin's is never this mod's.
  const pm = { plugin: 'marvin-progress@emprove' }
  expect(progressFirst([{ plugin: 'marvin@emprove' }, x, pm])).toEqual([pm, { plugin: 'marvin@emprove' }, x])
  for (const rows of [[p, m], [p, x, y, m], [m, x], [x, y], [p], [pm, m], []]) expect(progressFirst(rows)).toBe(rows)
})

test('band: the list hook hands on the reordered rows, and the event untouched when nothing moves', async () => {
  let hook: ((...a: unknown[]) => unknown) | undefined
  const on = ((_event: string, matcher: { component?: string }, fn: (...a: unknown[]) => unknown) => {
    if (matcher.component === 'AbovePromptList') hook = fn
  }) as unknown as On
  registerBandOrder(on)
  const seen: unknown[] = []
  const next = (e: unknown) => (seen.push(e), 'drawn')
  const rows = [{ plugin: 'other', tree: {} }, { plugin: 'marvin', tree: {} }, { plugin: 'marvin-progress', tree: {} }]
  const e = { component: 'AbovePromptList', props: { rows, maxRows: 10 } }
  expect(await hook?.({}, e, next)).toBe('drawn')
  expect(seen[0]).toEqual({ component: 'AbovePromptList', props: { rows: [rows[2], rows[0], rows[1]], maxRows: 10 } })
  const kept = { component: 'AbovePromptList', props: { rows: [rows[2]!, rows[0]!, rows[1]!] } }
  await hook?.({}, kept, next)
  expect(seen[1]).toBe(kept)
})

// ---------------------------------------------------------------------------
// Composition with marvin as it ships (v0.45.1) and a third plugin: the band reads progress,
// the other plugin's row, then questions, on both engines and whatever order the two
// `AbovePromptList` hooks run in. marvin's seat sets that order: seated above this mod its
// list hook runs first, below it second, beside it (the same tier) either way.

// marvin's band as v0.45.1 ships it: a copy of hooks/questions/band.tsx at
// agent-operating-kit f299bfa (bandText, isOwnRow, questionsLast and both hooks), with
// `pendingCount` fixed at 2 and the pane's opener left out. An inline plugin is loaded on
// its own source, so the helpers live inside `register` and each variant is written out whole.
const marvinV0451 = {
  name: 'marvin',
  tier: 'append',
  register(on: On) {
    type BandRow = { plugin: string }
    const bandText = (n: number) => `❓ ${n} open ${n === 1 ? 'question' : 'questions'}`
    const isOwnRow = (rowPlugin: string, plugin: string): boolean => rowPlugin === plugin || rowPlugin.startsWith(`${plugin}@`)
    const questionsLast = <R extends BandRow>(rows: readonly R[], plugin: string): R[] => [
      ...rows.filter(r => !isOwnRow(r.plugin, plugin)),
      ...rows.filter(r => isOwnRow(r.plugin, plugin)),
    ]
    on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
      const n: number = 2 // pendingCount($) in v0.45.1
      if (n === 0 || e.props.hasSurvey) return next(e)
      const beneath = await next(e)
      const { Box, Button } = $.ui.resolve(e)
      return (
        <Box flexDirection="column">
          {beneath}
          <Button key="questions-band" plain onPress={() => undefined}>
            {bandText(n)}
          </Button>
        </Box>
      )
    })
    type ListInput = { props?: { rows?: readonly BandRow[] } }
    on('ui.render', { component: 'AbovePromptList' } as never, (($: any, e: ListInput, next: (e: ListInput) => unknown) => {
      const rows = e?.props?.rows
      const plugin: string = $.plugin.name
      if (!Array.isArray(rows) || !rows.some(r => isOwnRow(r.plugin, plugin))) return next(e)
      return next({ ...e, props: { ...e.props, rows: questionsLast(rows, plugin) } })
    }) as never)
  },
} as const

// The same band without its `AbovePromptList` hook: this mod alone must still put its row first.
const marvinNoList = {
  name: 'marvin',
  tier: 'append',
  register(on: On) {
    on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
      if (e.props.hasSurvey) return next(e)
      const beneath = await next(e)
      const { Box, Button } = $.ui.resolve(e)
      return (
        <Box flexDirection="column">
          {beneath}
          <Button key="questions-band" plain onPress={() => undefined}>
            ❓ 2 open questions
          </Button>
        </Box>
      )
    })
  },
} as const

// A third plugin with a row of its own: its text, then whatever is beneath it in a
// 2.1.318 chain (Claude Code's own node dropped).
const OTHER = 'other plugin row'
const otherBelow = {
  name: 'other',
  tier: 'append',
  register(on: On) {
    on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
      const drawn = await next(e)
      const beneath = drawn && typeof drawn === 'object' && (drawn as { type?: string }).type !== 'engine' ? drawn : null
      const { Box, Text } = $.ui.resolve(e)
      return (
        <Box flexDirection="row">
          <Text key="other-row">other plugin row</Text>
          {beneath}
        </Box>
      )
    })
  },
} as const
const otherAbove = { ...otherBelow, tier: 'prepend' } as const

const SEATS = ['prepend', 'append', 'user'] as const

// The two list hooks composed in both orders, over every arrangement of the rows: this mod's
// "mine first" and marvin's "mine last" (questionsLast above) always give progress, the
// others in the order they came, then questions.
test('band: progressFirst and marvin v0.45.1 questionsLast agree in either order', () => {
  type BandRow = { plugin: string }
  const isKitRow = (r: BandRow): boolean => r.plugin === 'marvin' || r.plugin.startsWith('marvin@')
  const questionsLast = <R extends BandRow>(rows: readonly R[]): R[] => [...rows.filter(r => !isKitRow(r)), ...rows.filter(r => isKitRow(r))]
  const perms = <T,>(xs: T[]): T[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map(p => [x, ...p])))
  for (const [mine, kit] of [['marvin-progress', 'marvin'], ['marvin-progress@emprove', 'marvin@emprove']]) {
    const [p, m, a, b] = [{ plugin: mine! }, { plugin: kit! }, { plugin: 'a' }, { plugin: 'b' }]
    for (const rows of perms([p, m, a, b])) {
      const others = rows.filter(r => r === a || r === b)
      for (const out of [questionsLast(progressFirst(rows)), progressFirst(questionsLast(rows))]) expect(out).toEqual([p, ...others, m])
    }
  }
})

/** Progress, then `other`, then questions: as stacked rows (2.1.330+), or as one shared row (2.1.318). */
const expectProductOrder = (tree: El, opts: { isQuestionsLast: boolean; isOtherSecond: boolean }): void => {
  const text = flat(tree)
  const [p, o, q] = [text.indexOf('Milestone Nine'), text.indexOf(OTHER), text.indexOf('❓ 2 open questions')]
  expect(p).toBeGreaterThan(-1)
  expect(o).toBeGreaterThan(-1)
  expect(q).toBeGreaterThan(-1)
  const rows = stacked(tree)
  if (rows) {
    const order = rows.map(r => r.plugin)
    expect(order[0]).toBe('marvin-progress')
    if (opts.isQuestionsLast) expect(order).toEqual(['marvin-progress', 'other', 'marvin'])
    expect(flat(rows[0]!.tree)).not.toContain('❓')
    expect(flat(rows[0]!.tree)).not.toContain(OTHER)
    expect(flat(rows.find(r => r.plugin === 'marvin')!.tree).trim()).toBe('❓ 2 open questions')
  } else {
    if (opts.isOtherSecond) expect(p).toBeLessThan(o)
    expect(p).toBeLessThan(q)
    if (opts.isQuestionsLast) expect(o).toBeLessThan(q)
    expect(text.trimEnd().endsWith('❓ 2 open questions')).toBe(opts.isQuestionsLast)
    // Claude Code's own node is dropped, never nested.
    expect(hasEngine(tree)).toBe(false)
  }
}

for (const seat of SEATS) {
  test(`band: progress, other, questions with marvin v0.45.1 seated ${seat}`, { plugins: [{ ...marvinV0451, tier: seat }, otherBelow] }, async ($, on) => {
    await session($, on)
    await report($)
    for (const surface of SURFACES) expectProductOrder(await mount($, surface, 160), { isQuestionsLast: true, isOtherSecond: true })
  })
  // The other plugin seated above this mod comes before it in the 2.1.330+ list, so only this
  // mod's list hook puts progress first there; on 2.1.318 a plugin seated above draws its own
  // row before the chain beneath, which no hook beneath it can change.
  test(`band: progress first over a plugin seated above, marvin v0.45.1 seated ${seat}`, { plugins: [{ ...marvinV0451, tier: seat }, otherAbove] }, async ($, on) => {
    await session($, on)
    await report($)
    for (const surface of SURFACES) {
      const tree = await mount($, surface, 160)
      if (stacked(tree)) expectProductOrder(tree, { isQuestionsLast: true, isOtherSecond: true })
      else expect(flat(tree).indexOf('Milestone Nine')).toBeLessThan(flat(tree).indexOf('❓ 2 open questions'))
    }
  })
  // Without marvin's list hook, this mod alone still puts its own row first.
  test(`band: progress first without marvin's list hook, marvin seated ${seat}`, { plugins: [{ ...marvinNoList, tier: seat }, otherAbove] }, async ($, on) => {
    await session($, on)
    await report($)
    for (const surface of SURFACES) {
      const tree = await mount($, surface, 160)
      const rows = stacked(tree)
      if (rows) expect(rows[0]!.plugin).toBe('marvin-progress')
      else expect(flat(tree).indexOf('Milestone Nine')).toBeLessThan(flat(tree).indexOf('❓ 2 open questions'))
    }
  })
}
