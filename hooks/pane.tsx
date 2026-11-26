import { atom, read, update } from 'claude-code'
import type { Elements, On } from 'claude-code'

import type { AgentRun, Flow, Panel, PlannedTask } from '../types'
import {
  FONT,
  LINE_H,
  STATUS_GLYPH,
  ctxBar,
  ctxOf,
  elapsed,
  endText,
  fitText,
  fmtCost,
  fmtTime,
  fmtTokens,
  gridSvg,
  gridTiles,
  headerHeight,
  modelName,
  mx,
  progressOf,
  rowCrab,
  runModel,
  startText,
  statusMark,
  svg,
  textWidth,
  xml,
} from './draw'
import { GENERIC, resolveAvatar, tierColor } from './avatar'
import type { Avatar } from './avatar'
import { glyphOf } from './costumes'
import { flowTitle, gateStrip } from './flow'
import { totalLabel } from './pricing'
import { plannedModel, tierOf } from './registry'
import { FLEET_DEFAULT, PANEL_DEFAULT, PRICING_DEFAULT, currentRegistry, isRtl, refreshRegistry, tierOfRun, tierWord, tr } from './state'

// The agents pane: Running, Planned and Done (collapsible). Marvin runs group under their
// issue key with the key's gate strip; a `marvin:*` run with no own run path groups as
// unlinked under its tier; any other subagent is listed as it is, with no group.

const flow = atom({ plugin: 'marvin-progress', key: 'flow' } as const, null)
const agents = atom({ plugin: 'marvin-progress', key: 'agents' } as const, [])
const panel = atom({ plugin: 'marvin-progress', key: 'panel' } as const, PANEL_DEFAULT)
const now = atom({ plugin: 'marvin-progress', key: 'now' } as const, 0)
const pricing = atom({ plugin: 'marvin-progress', key: 'pricing' } as const, PRICING_DEFAULT)
const fleet = atom({ plugin: 'marvin-progress', key: 'fleet' } as const, FLEET_DEFAULT)

type Group = { id: string; head: string; strip: string; runs: AgentRun[] }

const bare = (type: string): string => type.replace(/^marvin:/, '')

const groupsOf = (runs: readonly AgentRun[], all: readonly AgentRun[], f: Flow | null): Group[] => {
  const s = tr()
  const out = new Map<string, Group>()
  for (const r of runs) {
    let g: Group
    if (r.link) {
      const k = r.link.key
      const title = f?.tasks.find(t => t.key === k)?.title
      const closed = f?.closed.includes(k) ? ` · ${s.isClosed} ✓` : ''
      g = out.get(`k:${k}`) ?? { id: `k:${k}`, head: `${k}${title ? ` · ${title}` : ''}${closed}`, strip: gateStrip(all, k), runs: [] }
    } else if (r.isUnlinked) {
      const tier = tierOfRun(r)
      g = out.get(`u:${tier}`) ?? { id: `u:${tier}`, head: `${s.unlinked} · ${tierWord(tier)}`, strip: '', runs: [] }
    } else {
      g = out.get('other') ?? { id: 'other', head: '', strip: '', runs: [] }
    }
    g.runs.push(r)
    out.set(g.id, g)
  }
  return [...out.values()]
}

const plannedOf = (f: Flow | null, list: readonly AgentRun[]): PlannedTask[] => {
  if (!f || f.isFinished) return []
  return f.tasks.filter(t => !f.closed.includes(t.key) && !list.some(a => a.link?.key === t.key))
}

const plannedTier = (t: PlannedTask): string => (t.persona ? tierOf(t.persona, '', currentRegistry()) : 'other')

// Each crab is its persona's own declaration (avatar.ts); a planned task with no persona is the generic crab.
const avatarOfRun = (a: AgentRun): Avatar => resolveAvatar(a.type, tierOfRun(a), currentRegistry())
const plannedAvatar = (t: PlannedTask): Avatar => (t.persona ? resolveAvatar(t.persona, plannedTier(t), currentRegistry()) : GENERIC)

const totals = (list: readonly AgentRun[], at: number) => {
  const cost = list.reduce((s, a) => s + a.costUsd, 0)
  const tokens = list.reduce((s, a) => s + a.tokens, 0)
  const start = Math.min(...list.map(a => a.startedAt))
  const end = Math.max(...list.map(a => a.endedAt ?? Math.max(at, a.startedAt)))
  return { cost, tokens, time: list.length ? end - start : 0 }
}

// A Marvin run's name is its persona; anything else its description.
const nameOf = (a: AgentRun): string => {
  if (a.link) return `${a.link.persona}${a.link.slice ? ` · ${a.link.slice}` : ''}`
  return a.type.startsWith('marvin:') && a.isUnlinked ? bare(a.type) : a.description || a.type
}

// tier · model · effort · rung · round · verdict, as far as known.
const metaOf = (a: AgentRun): string[] => {
  const s = tr()
  const meta = [runModel(a)]
  if (a.link?.rung) meta.push(`${s.rung} ${a.link.rung}`)
  if (a.link) meta.push(a.isRoundLocal ? `~${a.round}` : `r${a.round}`)
  else if (a.round > 1) meta.push(`${s.round} ${a.round}`)
  if (a.gate?.startsWith('validate-') && a.status !== 'running') meta.push(`${s.verdict} ${a.verdict ?? '?'}`)
  if (a.status === 'failed') meta.push(s.failed)
  return meta
}

// --- desktop drawings: each row is one SVG, as the band above the prompt is.

const headerSvg = (W: number, title: string, t: ReturnType<typeof totals>, label: string): string => {
  const s = tr()
  const gap = 6
  const tw = (W - gap * 2) / 3
  const top = title ? 28 : 0
  const tile = (i: number, k: string, v: string) =>
    `<rect class="tile" x="${mx(W, i * (tw + gap), tw)}" y="${top}" width="${tw}" height="40" rx="8"/>
<text class="s" ${startText(W, i * (tw + gap) + 9, top + 16)} font-family="${FONT}" font-size="11">${xml(k)}</text>
<text class="t" ${startText(W, i * (tw + gap) + 9, top + 33, false)} font-family="${FONT}" font-size="15" font-weight="600" font-variant-numeric="tabular-nums">${v}</text>`
  return svg(
    W,
    headerHeight(title),
    `${title ? `<text class="t" ${startText(W, 0, 15)} font-family="${FONT}" font-size="14" font-weight="600">${xml(fitText(title, 14, W))}</text>` : ''}
${tile(0, fitText(`${s.cost} · ${label}`, 11, tw - 18), '≈' + fmtCost(t.cost))}${tile(1, s.tokens, fmtTokens(t.tokens))}${tile(2, s.time, fmtTime(t.time))}`,
  )
}

/** One run's row on the desktop; the fleet pane draws a child's runs with it too. */
export const agentSvg = (W: number, a: AgentRun, at: number): string => {
  const s = tr()
  const tier = tierOfRun(a)
  const color = tierColor(tier)
  const ctx = ctxOf(a)
  const textW = W - 42 - 22
  const progress = progressOf(a)
  const stats = `${s.ctx} ${ctx}% · ${fmtTokens(a.contextTokens)}  ≈${fmtCost(a.costUsd)}  ${fmtTime(elapsed(a, at))}`
  const steps = a.stepTotal ? `${a.stepDone ?? 0}/${a.stepTotal}${a.stepNote ? ' · ' + a.stepNote : ''}` : ''
  const stepsW = Math.max(0, textW - textWidth(stats, 11) - 12)
  // Without reported steps the bar falls back to the context, drawn grey.
  const fillW = Math.round(textW * (progress ?? ctx / 100))
  const name = nameOf(a)
  const sub = a.link || a.isUnlinked ? a.description : ''
  return svg(
    W,
    66,
    `${rowCrab(W, 0, 14, avatarOfRun(a), false, a.status === 'running')}
<text class="t" ${startText(W, 42, 18)} font-family="${FONT}" font-size="13" font-weight="600">${xml(fitText(name, 13, textW))}${sub ? `<tspan class="s" font-weight="400">  ${xml(fitText(sub, 12, Math.max(0, textW - textWidth(name, 13) - 12)))}</tspan>` : ''}</text>
<text ${startText(W, 42, 34)} font-family="${FONT}" font-size="11"><tspan fill="${color}">${xml(tier === 'other' ? a.type : tierWord(tier))}</tspan><tspan class="s">  ${xml(metaOf(a).join('  ·  '))}</tspan></text>
${steps && stepsW > 30 ? `<text class="t" ${startText(W, 42, 49)} font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${xml(fitText(steps, 11, stepsW))}</text>` : ''}
<text class="s" ${endText(W, 42 + textW, 49, true)} font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${stats}</text>
<rect class="k" x="${mx(W, 42, textW)}" y="55" width="${textW}" height="4" rx="2"/><rect${progress === null ? ' class="m"' : ''} x="${mx(W, 42, fillW)}" y="55" width="${fillW}" height="4" rx="2"${progress === null ? '' : ` fill="${color}"`}/>
${statusMark(mx(W, W - 8), 16, a.status, color)}
<line class="ln" x1="0" y1="65.5" x2="${W}" y2="65.5"/>`,
  )
}

const plannedMeta = (t: PlannedTask): string[] => {
  const meta: string[] = []
  if (t.size) meta.push(`size ${t.size}`)
  if (t.persona) meta.push(bare(t.persona))
  const model = t.persona ? plannedModel(t.persona, currentRegistry()) : ''
  if (model) meta.push(model)
  if (t.after.length) meta.push(`${tr().after} ${t.after.join(', ')}`)
  return meta
}

const plannedSvg = (W: number, t: PlannedTask): string => {
  const tier = plannedTier(t)
  const color = tierColor(tier)
  const textW = W - 42 - 22
  return svg(
    W,
    46,
    `${rowCrab(W, 0, 6, plannedAvatar(t), true)}
<text class="s" ${startText(W, 42, 18)} font-family="${FONT}" font-size="13" font-weight="600">${xml(fitText(`${t.key} · ${t.title}`, 13, textW))}</text>
<text ${startText(W, 42, 34)} font-family="${FONT}" font-size="11"><tspan fill="${color}">${xml(tierWord(tier))}</tspan><tspan class="m">  ${xml(plannedMeta(t).join('  ·  '))}</tspan></text>
${statusMark(mx(W, W - 8), 16, 'planned', color)}
<line class="ln" x1="0" y1="45.5" x2="${W}" y2="45.5"/>`,
  )
}

const compactSvg = (W: number, list: readonly AgentRun[], planned: readonly PlannedTask[], t: ReturnType<typeof totals>): string => {
  const icons = [
    ...list.filter(a => a.status === 'running').map(a => ({ k: avatarOfRun(a), c: tierColor(tierOfRun(a)), s: 'running', dim: false })),
    ...list.filter(a => a.status !== 'running').map(a => ({ k: avatarOfRun(a), c: tierColor(tierOfRun(a)), s: a.status, dim: false })),
    ...planned.map(p => ({ k: plannedAvatar(p), c: tierColor(plannedTier(p)), s: 'planned', dim: true })),
  ]
  const fit = Math.max(1, Math.floor((W - 150) / 36))
  const shown = icons.slice(0, fit)
  const more = icons.length - shown.length
  const body = shown
    .map((ic, i) => rowCrab(W, i * 36, 0, ic.k, ic.dim, ic.s === 'running') + (ic.s === 'running' ? `<circle class="live" cx="${mx(W, i * 36 + 32)}" cy="4" r="3" fill="${ic.c}"/>` : ''))
    .join('')
  const x = shown.length * 36 + (more ? 4 : 0)
  return svg(
    W,
    32,
    `${body}${more ? `<text class="s" ${startText(W, x, 21, false)} font-family="${FONT}" font-size="12">+${more}</text>` : ''}
<text class="s" ${endText(W, W, 21)} font-family="${FONT}" font-size="12" font-variant-numeric="tabular-nums">≈${fmtCost(t.cost)} · ${fmtTokens(t.tokens)} · ${fmtTime(t.time)}</text>`,
  )
}

type Ink = Pick<Elements['terminal'], 'Box' | 'Text'>

/** One run's rows in the terminal; the fleet pane draws a child's runs with it too. */
export function runRow(ui: Ink, a: AgentRun, at: number, barW: number) {
  const s = tr()
  const { Box, Text } = ui
  const tier = tierOfRun(a)
  const color = tierColor(tier)
  const av = avatarOfRun(a)
  const ctx = ctxOf(a)
  const progress = progressOf(a)
  const steps = a.stepTotal ? `${a.stepDone ?? 0}/${a.stepTotal}${a.stepNote ? ' ' + a.stepNote : ''} · ` : ''
  const sub = a.link || a.isUnlinked ? a.description : ''
  return (
    <Box key={a.id} flexDirection="column" marginBottom={1}>
      <Box flexDirection="row" gap={1}>
        <Text color={av.color}>{glyphOf(av.costume)}</Text>
        <Text bold wrap="truncate-end">
          {nameOf(a)}
        </Text>
        {sub ? (
          <Text dimColor wrap="truncate-end">
            {sub}
          </Text>
        ) : null}
        <Text color={a.status === 'failed' ? 'red' : a.status === 'done' ? 'green' : color}>{STATUS_GLYPH[a.status]}</Text>
      </Box>
      <Text dimColor wrap="truncate-end">
        {'  '}
        {tier === 'other' ? a.type : tierWord(tier)} · {metaOf(a).join(' · ')}
      </Text>
      <Text wrap="truncate-end">
        {'  '}
        {progress === null ? <Text dimColor>{ctxBar(ctx, barW)}</Text> : <Text color={color}>{ctxBar(progress * 100, barW)}</Text>}
        <Text dimColor>
          {' '}
          {steps}
          {s.ctx} {ctx}% · {fmtTokens(a.contextTokens)} ≈{fmtCost(a.costUsd)} {fmtTime(elapsed(a, at))}
        </Text>
      </Text>
    </Box>
  )
}

export function registerPane(on: On): void {
  on('ui.render', { component: 'Pane', requestId: 'marvin-agents' }, async ($, e) => {
    const s = tr()
    // Read while drawing, so a new publish of marvin's registry draws the pane again.
    await refreshRegistry($)
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const list = await read($, agents)
    const f = await read($, flow)
    const p: Panel = await read($, panel)
    const at = Math.max(await read($, now), ...list.map(a => a.startedAt), 0)

    const running = list.filter(a => a.status === 'running').reverse()
    const finished = list.filter(a => a.status !== 'running').reverse()
    const runGroups = groupsOf(running, list, f)
    const doneGroups = groupsOf(finished, list, f)
    const planned = plannedOf(f, list)
    const t = totals(list, at)
    const priced = await read($, pricing)
    const label = totalLabel(list.filter(a => a.costUsd > 0).map(a => a.model), priced.rates, priced.label)
    // The pane's title says "Agents"; inside, only the milestone and epic.
    const title = f && !f.isFinished ? flowTitle(f) : ''

    // In a fleet master the header toggles between this session and the fleet (its own pane).
    const isMaster = (await read($, fleet)).isMaster
    const toggleCompact = (
      <Box key="tools" flexDirection="row" gap={1}>
        {isMaster ? <Button key="marvin-view-fleet" label={s.fleet.pane} plain onPress={() => $.ui.open({ id: 'marvin-fleet', title: s.fleet.pane }).then(() => undefined)} /> : null}
        <Button key="compact" label={p.isCompact ? s.expand : s.collapse} plain onPress={() => update($, panel, prev => ({ ...prev, isCompact: !prev.isCompact }))} />
      </Box>
    )
    const toggleDone = (
      <Button
        key="done"
        label={`${p.isDoneCollapsed ? (isRtl() ? '◂' : '▸') : '▾'} ${s.finished} · ${finished.length}`}
        plain
        onPress={() => update($, panel, prev => ({ ...prev, isDoneCollapsed: !prev.isDoneCollapsed }))}
      />
    )
    const isEmpty = list.length === 0 && planned.length === 0
    const summary = `≈${fmtCost(t.cost)} ${label}, ${fmtTokens(t.tokens)} ${s.tokensWord}, ${fmtTime(t.time)}`
    // A group's head: its key and title, then its gate strip, as text on both surfaces.
    const head = (g: Group) =>
      g.head ? (
        <Box key={`h-${g.id}`} flexDirection="column">
          <Text bold wrap="truncate-end">
            {g.head}
          </Text>
          {g.strip ? (
            <Text dimColor wrap="truncate-end">
              {g.strip}
            </Text>
          ) : null}
        </Box>
      ) : null
    const headLines = (gs: readonly Group[]) => gs.reduce((n, g) => n + (g.head ? 1 : 0) + (g.strip ? 1 : 0), 0)

    if (e.surface === 'desktop' && 'Svg' in ui) {
      const { Svg } = ui
      const W = Math.max(240, Math.min(900, (e.props.bodyColumns || 40) * 8 - 8))
      const align = isRtl() ? 'flex-end' : undefined
      if (p.isCompact) {
        return (
          <Box flexDirection="column" gap={1} alignItems={align}>
            <Svg source={compactSvg(W, list, planned, t)} alt={`${list.length} ${s.agentsCount}, ${summary}`} width={W} height={32} />
            {toggleCompact}
          </Box>
        )
      }
      const rowOf = (a: AgentRun, word: string) => (
        <Svg key={a.id} source={agentSvg(W, a, at)} alt={`${nameOf(a)}: ${modelName(a.model)}, ${word}`} width={W} height={66} />
      )
      const shownDone = p.isDoneCollapsed ? [] : doneGroups
      const lines =
        1 + (isEmpty ? 1 : 0) + (running.length > 0 ? 1 : 0) + (finished.length > 0 ? 1 : 0) + (planned.length > 0 ? 1 : 0) + headLines(runGroups) + headLines(shownDone)
      const gridH = headerHeight(title) + lines * LINE_H + (running.length + (p.isDoneCollapsed ? 0 : finished.length)) * 66 + planned.length * 46
      return (
        <Box flexDirection="column">
          {/* The grid sizes the pane; the content is placed over it, as an absolute Box paints over the siblings before it. */}
          {gridTiles(gridH).map((tileH, i) => (
            <Svg key={`grid-${i}`} source={gridSvg(W, tileH)} alt="dotted grid" width={W} height={tileH} />
          ))}
          <Box flexDirection="column" position="absolute" top={0} left={0} right={0} alignItems={align}>
            <Svg source={headerSvg(W, title, t, label)} alt={title ? `${title}: ${summary}` : summary} width={W} height={headerHeight(title)} />
            {toggleCompact}
            {isEmpty && <Text dimColor>{s.empty}</Text>}
            {running.length > 0 && <Text dimColor>{`${s.running} · ${running.length}`}</Text>}
            {runGroups.flatMap(g => [head(g), ...g.runs.map(a => rowOf(a, s.isRunning))])}
            {planned.length > 0 && <Text dimColor>{`${s.planned} · ${planned.length}`}</Text>}
            {planned.map(pl => (
              <Svg key={`plan-${pl.key}`} source={plannedSvg(W, pl)} alt={`${pl.key} ${pl.title}: ${s.isPlanned}`} width={W} height={46} />
            ))}
            {finished.length > 0 && toggleDone}
            {shownDone.flatMap(g => [head(g), ...g.runs.map(a => rowOf(a, s.isFinished))])}
          </Box>
        </Box>
      )
    }

    // Terminal: the same content in text rows.
    const cols = Math.max(24, e.props.bodyColumns || 40)
    const barW = Math.max(6, Math.min(20, cols - 34))
    const row = (a: AgentRun) => runRow(ui as Ink, a, at, barW)

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold wrap="truncate-end">
            {title}
          </Text>
          {toggleCompact}
        </Box>
        <Text dimColor>
          ≈{fmtCost(t.cost)} {label} · {fmtTokens(t.tokens)} {s.tokensWord} · {fmtTime(t.time)}
        </Text>
        {p.isCompact ? (
          <Text wrap="truncate-end">
            {[...running, ...finished].map(a => (
              <Text key={a.id} color={avatarOfRun(a).color}>
                {STATUS_GLYPH[a.status]}{' '}
              </Text>
            ))}
            {planned.map(pl => (
              <Text key={`plan-${pl.key}`} dimColor>
                ◷{' '}
              </Text>
            ))}
          </Text>
        ) : (
          <Box flexDirection="column" marginTop={1}>
            {isEmpty && <Text dimColor>{s.empty}</Text>}
            {running.length > 0 && <Text dimColor>{`${s.running} · ${running.length}`}</Text>}
            {runGroups.flatMap(g => [head(g), ...g.runs.map(row)])}
            {planned.length > 0 && <Text dimColor>{`${s.planned} · ${planned.length}`}</Text>}
            {planned.map(pl => {
              const tier = plannedTier(pl)
              const av = plannedAvatar(pl)
              return (
                <Box key={`plan-${pl.key}`} flexDirection="column" marginBottom={1}>
                  <Text dimColor wrap="truncate-end">
                    <Text color={av.color}>{glyphOf(av.costume)}</Text> {pl.key} · {pl.title} ◷
                  </Text>
                  <Text dimColor wrap="truncate-end">
                    {'  '}
                    {[tierWord(tier), ...plannedMeta(pl)].join(' · ')}
                  </Text>
                </Box>
              )
            })}
            {finished.length > 0 && toggleDone}
            {!p.isDoneCollapsed && doneGroups.flatMap(g => [head(g), ...g.runs.map(row)])}
          </Box>
        )}
      </Box>
    )
  })
}
