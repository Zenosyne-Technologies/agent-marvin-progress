import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { GENERIC, TIER_DEFAULTS, checkSprite, resolveAvatar } from './avatar'
import { CRAB_CSS, GLYPH } from './costumes'

// Avatars come from marvin's published `marvin.personas`. A stand-in `marvin` plugin owns
// that value here and publishes it through a tool only this test calls, so a drawing reads
// it exactly as it reads the real one, and a second publish reaches a drawing already up.

const PLUGIN = 'marvin-progress'
const SURFACES = ['terminal', 'desktop'] as const
type Surface = (typeof SURFACES)[number]
const PANE = { component: 'Pane', requestId: 'marvin-agents', props: { title: '', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as const
const BAND = { component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns: 120, scroll: { offset: 0, bodyRows: 4 }, view: {} } } as const
const S = '20261126T000000Z-0b6f2d1e-aaaa-bbbb-cccc-0123456789ab'
const BRIEFING = 'Path: `.marvin/runs/<session>/<KEY|adhoc>/<UTC timestamp>-<persona>[-<rung>][-a<attempt>][-<slice>].md`'

const marvinStub = {
  name: 'marvin',
  tier: 'append',
  register(on: On) {
    on('tool.call', { tool: /^marvin-publish$/ }, async ($, e) => {
      await $.state.set({ plugin: 'marvin', key: 'personas' }, (e as unknown as { reg: never }).reg)
      return { result: 'ok' }
    })
  },
} as const

type Decl = { avatar?: unknown; avatar_color?: unknown; avatar_motion?: unknown; sprite?: unknown }
const persona = (name: string, tier: string, decl: Decl = {}) => ({ name, tier, model: 'Opus 5.5', effort: 'medium', gate: 'build', ...decl })
const registry = (personas: unknown[], costumes: string[] = [], motions: string[] = []) => ({ version: '1', profile: 'opus', personas, rungs: [], costumes, motions, step_text: '' })
const publish = ($: Engine, reg: unknown) => $.tool.call({ tool: 'marvin-publish', reg } as never)

function world(on: On): void {
  mock.clock(on, { now: Date.parse('2026-11-26T02:00:00Z') })
  mock.store(on)
  mock.env(on, { HOME: '/nowhere', LANG: 'en_US.UTF-8' })
  on('process.run', () => ({ value: { exitCode: 14, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.repo', () => ({ value: { root: '/repo', remote: null, internal: false } }) as never)
  on('fs.read', ((_$: unknown, e: { path: string }) => {
    if (e.path === '/repo/.marvin/agents/briefing.md') return { value: BRIEFING }
    throw new Error(`no file ${e.path}`)
  }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  // 2.1.318's test kit has no bottom for ui.render: answer as Claude Code does, with its own node.
  on('ui.render', () => ({ type: 'engine', ref: 0 }) as never)
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: `a${++n}` }))
  on('turn.complete', ((_$: unknown, e: { answer: string }) => ({ text: e.answer })) as never)
}

let spawned = 0
const spawn = async ($: Engine, type: string): Promise<void> => {
  spawned++
  const name = type.replace(/^marvin:/, '')
  const prompt = `Do the work.\nRun report: .marvin/runs/${S}/AOS-9/20261126T0${String(spawned).padStart(5, '0')}Z-${name}.md`
  await $.agent.spawn({ tool_use_id: `t${spawned}`, prompt, description: `${name} run`, subagentType: type, provider: 'engine', parentModel: 'claude-opus-5-5', background: false, fork: false } as never)
}
const complete = ($: Engine, agentId: string) =>
  ($.turn.complete as (e: unknown) => Promise<unknown>)({ agentId, reason: 'answer', answer: 'Done.', durationMs: 1, isAborted: false, turnId: `turn-${agentId}` })

type El = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
const nodes = (node: unknown, out: El[] = []): El[] => {
  if (!node || typeof node !== 'object') return out
  const el = node as El
  out.push(el)
  for (const c of el.children ?? []) nodes(c, out)
  return out
}
const text = (el: El): string => (el.children ?? []).map(c => (typeof c === 'string' ? c : text(c as El))).join('')
const GLYPHS = new Set<string>(Object.values(GLYPH))

// What a drawing shows as avatars: desktop, each crab's `costume/color/motion[/sprite]`
// (and whether it moves); terminal, each avatar glyph with its colour.
async function avatars($: Engine, surface: Surface, at: typeof PANE | typeof BAND = PANE): Promise<string[]> {
  const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...at } as never)
  const out = shown(await ui.drawn(), surface)
  await ui.unmount()
  return out
}
function shown(tree: unknown, surface: Surface): string[] {
  const all = nodes(tree)
  if (surface === 'terminal') return all.filter(n => n.type === 'Text' && GLYPHS.has(text(n))).map(n => `${text(n)} ${String(n.props?.color)}`)
  const sources = all.filter(n => n.type === 'Svg').map(n => String(n.props?.source))
  return sources.flatMap(s => [...s.matchAll(/data-avatar="([^"]+)"/g)].map(m => m[1] ?? ''))
}
const glyphOf = (costume: keyof typeof GLYPH, color: string) => `${GLYPH[costume]} ${color}`

test('avatar: declared', { plugins: [marvinStub] }, async ($, on) => {
  world(on)
  await publish($, registry([persona('marvin:developer', 'heavy', { avatar: 'detective', avatar_color: '#123456', avatar_motion: 'scribble' })]))
  await spawn($, 'marvin:developer')
  for (const surface of SURFACES) {
    const got = await avatars($, surface)
    expect(got).toContain(surface === 'desktop' ? 'detective/#123456/scribble/moving' : glyphOf('detective', '#123456'))
  }
  // The accent is painted, the motion class set on the moving crab.
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...PANE } as never)
  const src = nodes(await ui.drawn()).filter(n => n.type === 'Svg').map(n => String(n.props?.source)).join('')
  expect(src).toContain('fill="#123456"')
  expect(src).toContain('class="c-detective m-scribble run"')
})

test('avatar: partial', { plugins: [marvinStub] }, async ($, on) => {
  world(on)
  // Only the colour is declared: the costume and motion are the tier's.
  await publish($, registry([persona('marvin:developer-small', 'small', { avatar_color: '#123456' })]))
  await spawn($, 'marvin:developer-small')
  const small = TIER_DEFAULTS.small
  for (const surface of SURFACES) {
    expect(await avatars($, surface)).toContain(surface === 'desktop' ? `${small.costume}/#123456/${small.motion}/moving` : glyphOf('builder', '#123456'))
  }
})

test('avatar: unknown slug', { plugins: [marvinStub] }, async ($, on) => {
  world(on)
  // An unknown costume and motion fall back alone; the valid colour stays. A slug the mod
  // can draw but the published vocabulary leaves out falls back too.
  const vocab = ['engineer', 'builder', 'racer', 'inspector', 'guard', 'painter', 'scribe', 'ponytail', 'courier', 'climber', 'astronaut', 'conductor', 'generic']
  await publish(
    $,
    registry(
      [
        persona('marvin:developer', 'heavy', { avatar: 'wizard', avatar_color: '#654321', avatar_motion: 'moonwalk' }),
        persona('marvin:researcher', 'heavy', { avatar: 'detective', avatar_motion: 'sweep' }),
      ],
      vocab,
    ),
  )
  await spawn($, 'marvin:developer')
  await spawn($, 'marvin:researcher')
  const heavy = TIER_DEFAULTS.heavy
  for (const surface of SURFACES) {
    const got = await avatars($, surface)
    if (surface === 'desktop') {
      expect(got).toContain(`${heavy.costume}/#654321/${heavy.motion}/moving`)
      expect(got).toContain(`${heavy.costume}/${heavy.color}/sweep/moving`)
      expect(got.join(' ')).not.toContain('wizard')
      expect(got.join(' ')).not.toContain('detective')
    } else {
      expect(got).toContain(glyphOf('engineer', '#654321'))
      expect(got).toContain(glyphOf('engineer', heavy.color))
    }
  }
})

test('avatar: bad color', { plugins: [marvinStub] }, async ($, on) => {
  world(on)
  const evil = '#123456"/><script>alert(1)</script><rect fill="'
  await publish(
    $,
    registry([
      persona('marvin:documenter', 'heavy', { avatar: 'scribe', avatar_color: 'red', avatar_motion: 'scribble' }),
      persona('marvin:validator-security', 'heavy', { avatar: 'guard', avatar_color: evil, avatar_motion: 'bob' }),
      persona('marvin:validator-visual', 'heavy', { avatar: 'painter', avatar_color: '#12345', avatar_motion: 'sweep' }),
    ]),
  )
  await spawn($, 'marvin:documenter')
  await spawn($, 'marvin:validator-security')
  await spawn($, 'marvin:validator-visual')
  const c = TIER_DEFAULTS.heavy.color
  for (const surface of SURFACES) {
    const got = await avatars($, surface)
    if (surface === 'desktop') expect(got).toEqual(expect.arrayContaining([`scribe/${c}/scribble/moving`, `guard/${c}/bob/moving`, `painter/${c}/sweep/moving`]))
    else expect(got).toEqual(expect.arrayContaining([glyphOf('scribe', c), glyphOf('guard', c), glyphOf('painter', c)]))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...PANE } as never)
    expect(JSON.stringify(await ui.drawn())).not.toContain('<script>')
    await ui.unmount()
  }
})

test('avatar: oversized sprite', { plugins: [marvinStub] }, async ($, on) => {
  world(on)
  const wide = { rows: ['x'.repeat(31)], palette: { x: '#112233' } }
  const tall = { rows: Array.from({ length: 29 }, () => 'x'), palette: { x: '#112233' } }
  const badHex = { rows: ['xx'], palette: { x: 'url(#a)' } }
  const good = { rows: ['..aa..', '.a..a.', '..aa..'], palette: { a: '#0A0B0C' } }
  await publish(
    $,
    registry([
      persona('marvin:validator-security', 'heavy', { avatar: 'guard', avatar_color: '#334455', avatar_motion: 'bob', sprite: wide }),
      persona('marvin:validator-visual', 'heavy', { avatar: 'painter', avatar_color: '#334455', avatar_motion: 'sweep', sprite: tall }),
      persona('marvin:documenter', 'heavy', { avatar: 'scribe', avatar_color: '#334455', avatar_motion: 'scribble', sprite: badHex }),
      persona('marvin:codex', 'heavy', { avatar: 'courier', avatar_color: '#334455', avatar_motion: 'bob', sprite: good }),
    ]),
  )
  for (const p of ['marvin:validator-security', 'marvin:validator-visual', 'marvin:documenter', 'marvin:codex']) await spawn($, p)
  for (const surface of SURFACES) {
    const got = await avatars($, surface)
    if (surface === 'desktop') {
      // A rejected sprite draws the costume art; the accepted one is drawn as the costume layer.
      expect(got).toEqual(expect.arrayContaining(['guard/#334455/bob/moving', 'painter/#334455/sweep/moving', 'scribe/#334455/scribble/moving', 'courier/#334455/bob/sprite/moving']))
    } else {
      expect(got).toEqual(expect.arrayContaining([glyphOf('guard', '#334455'), glyphOf('painter', '#334455'), glyphOf('scribe', '#334455'), glyphOf('courier', '#334455')]))
    }
  }
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...PANE } as never)
  const src = nodes(await ui.drawn()).filter(n => n.type === 'Svg').map(n => String(n.props?.source)).join('')
  expect(src).toContain('fill="#0A0B0C"')
  expect(src).not.toContain('#112233')
  expect(src).not.toContain('url(#a)')
  // The shape is checked again here, whatever marvin's module let through.
  expect(checkSprite(wide)).toBeNull()
  expect(checkSprite(tall)).toBeNull()
  expect(checkSprite(badHex)).toBeNull()
  expect(checkSprite({ rows: 'x', palette: {} })).toBeNull()
  expect(checkSprite({ rows: ['ab'], palette: { ab: '#000000' } })).toBeNull()
  expect(checkSprite(good)).toEqual(good)
})

test('avatar: no registry', async ($, on) => {
  world(on)
  // marvin published nothing: tiers come from the model prefix, avatars from the tier.
  await spawn($, 'marvin:developer')
  await spawn($, 'general-purpose')
  await spawn($, 'Explore')
  const heavy = TIER_DEFAULTS.heavy
  for (const surface of SURFACES) {
    const got = await avatars($, surface)
    if (surface === 'desktop') {
      expect(got).toEqual(expect.arrayContaining([`${heavy.costume}/${heavy.color}/${heavy.motion}/moving`, `generic/${GENERIC.color}/walk/moving`, `explore/${GENERIC.color}/turn/moving`]))
    } else {
      expect(got).toEqual(expect.arrayContaining([glyphOf('engineer', heavy.color), glyphOf('generic', GENERIC.color), glyphOf('explore', GENERIC.color)]))
    }
  }
  expect(resolveAvatar('marvin:developer', 'heavy', null)).toEqual(heavy)
  expect(resolveAvatar('marvin:nobody', 'other', null)).toEqual(GENERIC)
  expect(resolveAvatar('general-purpose', 'heavy', null)).toEqual(GENERIC)
})

test('avatar: main session', async ($, on) => {
  world(on)
  // The main session has no persona file: the orchestrator's conductor, drawn in the band.
  await $.tool.call({ tool: 'mcp__marvin-progress__progress', epic: 'Avatars', tasks: [{ key: 'AOS-9', title: 'Crabs', after: [] }] } as never)
  const o = TIER_DEFAULTS.orchestrator
  expect(o.costume).toBe('conductor')
  expect(resolveAvatar('', 'orchestrator', null)).toEqual(o)
  for (const surface of SURFACES) {
    expect(await avatars($, surface, BAND)).toEqual([surface === 'desktop' ? `conductor/${o.color}/${o.motion}` : glyphOf('conductor', o.color)])
  }
})

test('avatar: reduced motion', { plugins: [marvinStub] }, async ($, on) => {
  world(on)
  await publish($, registry([persona('marvin:developer', 'heavy', { avatar: 'builder', avatar_color: '#123456', avatar_motion: 'tap' })]))
  await spawn($, 'marvin:developer')
  await complete($, 'a1')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...PANE } as never)
    const tree = await ui.drawn()
    await ui.unmount()
    if (surface === 'terminal') {
      // The terminal draws a glyph: nothing animates there at all.
      expect(nodes(tree).filter(n => n.type === 'Svg')).toHaveLength(0)
      expect(shown(tree, surface)).toContain(glyphOf('builder', '#123456'))
      continue
    }
    const src = nodes(tree).filter(n => n.type === 'Svg').map(n => String(n.props?.source)).join('')
    // A crab that is not moving carries no animation class at all.
    expect(shown(tree, surface)).toContain('builder/#123456/tap')
    expect(src).toContain('class="c-builder"')
    expect(src).not.toMatch(/class="c-[a-z]+ [^"]*(m-|run)/)
    // Every animation is keyed on `.run` and `prefers-reduced-motion` stops all of them.
    expect(src).toContain('@media (prefers-reduced-motion: reduce){.run,.run *{animation:none!important}}')
  }
  const rules = CRAB_CSS.replace(/@media[^{]*\{([^{}]*\{[^}]*\})*\}/g, '').match(/[^{}]+\{[^}]*animation:(?!none)[^}]*\}/g) ?? []
  expect(rules.length).toBeGreaterThan(5)
  for (const r of rules) expect(r.split('{')[0]).toContain('.run')
})

test('avatar: registry change redraws', { plugins: [marvinStub] }, async ($, on) => {
  world(on)
  await spawn($, 'marvin:developer')
  // The pane and the band (which draws the newest running run's crab) both follow it.
  for (const [surface, at] of SURFACES.flatMap(s => [[s, PANE], [s, BAND]] as const)) {
    await publish($, registry([persona('marvin:developer', 'heavy', { avatar: 'detective', avatar_color: '#111111', avatar_motion: 'sweep' })]))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...at } as never)
    expect(shown(await ui.drawn(), surface)).toContain(surface === 'desktop' ? 'detective/#111111/sweep/moving' : glyphOf('detective', '#111111'))
    // A new publish redraws the drawing already up: nothing else happens in between.
    await publish($, registry([persona('marvin:developer', 'heavy', { avatar: 'scribe', avatar_color: '#222222', avatar_motion: 'scribble' })]))
    const after = shown(await ui.drawn(), surface)
    expect(after).toContain(surface === 'desktop' ? 'scribe/#222222/scribble/moving' : glyphOf('scribe', '#222222'))
    expect(after.join(' ')).not.toContain('#111111')
    await ui.unmount()
  }
})
