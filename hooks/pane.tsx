import { atom, read, update } from 'claude-code'
import type { Elements, On } from 'claude-code'

import type { AgentRun, Flow, Panel, PlannedTask } from '../types'
import { LINE_H, STATUS_GLYPH, ctxBar, ctxOf, elapsed, fmtCost, fmtTime, fmtTokens, gridSvg, gridTiles, headerHeight, modelName, progressOf } from './draw'
import { tierColor } from './avatar'
import { glyphOf } from './costumes'
import { flowTitle, gateStrip } from './flow'
import { agentSvg, avatarOfRun, crabTileSvg, headerSvg, metaOf, nameOf, plannedAvatar, plannedMeta, plannedSvg, plannedTier, totals } from './pane-svg'
import { detailCard, detailHeight, detailRows, hasPointer, hoverName, hoverTag, isOpenRun, personaName, toggleRun } from './detail'
import type { DetailRow } from './detail'
import { totalLabel } from './pricing'
import { FLEET_DEFAULT, PANEL_DEFAULT, PRICING_DEFAULT, isRtl, refreshRegistry, tierOfRun, tierWord, tr } from './state'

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

type Ink = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button'>

/**
 * How a run's text rows behave: with `onToggle` the title line is a Button that opens
 * the detail card (`detail`, drawn while `isOpen`); with `pointer` (desktop, mobile) a
 * hover over the row reveals the persona and its tier.
 */
export type RowOpts = { isOpen?: boolean; onToggle?: () => unknown; toggleKey?: string; pointer?: boolean; detail?: readonly DetailRow[] }

/** One run's rows in text (terminal, mobile); the fleet pane draws a child's runs with it too. */
export function runRow(ui: Ink, a: AgentRun, at: number, barW: number, o: RowOpts = {}) {
  const s = tr()
  const { Box, Text, Button } = ui
  const tier = tierOfRun(a)
  const color = tierColor(tier)
  const av = avatarOfRun(a)
  const ctx = ctxOf(a)
  const progress = progressOf(a)
  const steps = a.stepTotal ? `${a.stepDone ?? 0}/${a.stepTotal}${a.stepNote ? ' ' + a.stepNote : ''} · ` : ''
  const sub = a.link || a.isUnlinked ? a.description : ''
  const statusColor = a.status === 'failed' ? 'red' : a.status === 'done' ? 'green' : color
  const toggle = o.onToggle
  const head = toggle ? (
    <Button key={o.toggleKey ?? `marvin-detail-${a.id}`} plain onPress={() => toggle()}>
      <Text dimColor>{o.isOpen ? '▾ ' : isRtl() ? '◂ ' : '▸ '}</Text>
      <Text color={av.color}>{glyphOf(av.costume)}</Text>
      {' '}
      <Text bold>{nameOf(a)}</Text>
      {sub ? <Text dimColor>{`  ${sub}`}</Text> : null}
      {' '}
      <Text color={statusColor}>{STATUS_GLYPH[a.status]}</Text>
    </Button>
  ) : (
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
      <Text color={statusColor}>{STATUS_GLYPH[a.status]}</Text>
    </Box>
  )
  return (
    <Box key={a.id} flexDirection="column" marginBottom={1}>
      {head}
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
      {o.pointer ? hoverTag(ui, hoverName(a), color, 2) : null}
      {o.isOpen && o.detail ? detailCard(ui, a, o.detail) : null}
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

    // A run's card, as the detail view lists it: the rate label is the one its own model is priced by.
    const detailOf = (a: AgentRun) => detailRows(a, f, at, totalLabel(a.costUsd > 0 ? [a.model] : [], priced.rates, priced.label))
    const toggleOf = (a: AgentRun) => () => toggleRun($, a.id)

    if (e.surface === 'desktop' && 'Svg' in ui) {
      const { Svg } = ui
      const W = Math.max(240, Math.min(900, (e.props.bodyColumns || 40) * 8 - 8))
      const align = isRtl() ? 'flex-end' : undefined
      if (p.isCompact) {
        // One tile a crab, so a hover names the crab under the pointer.
        const tiles = [
          ...[...running, ...finished].map(a => ({ id: a.id, av: avatarOfRun(a), color: tierColor(tierOfRun(a)), status: a.status as string, name: hoverName(a) })),
          ...planned.map(pl => ({ id: `plan-${pl.key}`, av: plannedAvatar(pl), color: tierColor(plannedTier(pl)), status: 'planned', name: pl.persona ? personaName(pl.persona, plannedTier(pl)) : `${pl.key} · ${pl.title}` })),
        ]
        return (
          <Box flexDirection="column" gap={1} alignItems={align}>
            <Box key="crabs" flexDirection={isRtl() ? 'row-reverse' : 'row'} flexWrap="wrap">
              {tiles.map(tl => (
                <Box key={`crab-${tl.id}`}>
                  <Svg source={crabTileSvg(tl.av, tl.color, tl.status)} alt={tl.name} width={36} height={32} />
                  {hoverTag(ui, tl.name, tl.color, 0, 2)}
                </Box>
              ))}
            </Box>
            <Text dimColor>{summary}</Text>
            {toggleCompact}
          </Box>
        )
      }
      const rowOf = (a: AgentRun, word: string) => {
        const color = tierColor(tierOfRun(a))
        const key = `marvin-detail-${a.id}`
        const isOpen = isOpenRun(p, a.id)
        return (
          <Box key={`agent-${a.id}`} flexDirection="column">
            <Svg source={agentSvg(W, a, at)} alt={`${nameOf(a)}: ${modelName(a.model)}, ${word}`} width={W} height={66} />
            {hoverTag(ui, hoverName(a), color, 5)}
            {isOpen ? (
              detailCard(ui, a, detailOf(a), { toggle: <Button key={key} label={`▾ ${s.detail.hide}`} plain onPress={toggleOf(a)} />, svg: Svg, width: W })
            ) : (
              <Box position="absolute" top={0} {...(isRtl() ? { left: 0 } : { right: 0 })} display="none" hover={{ display: 'flex' }}>
                <Button key={key} label={`${isRtl() ? '◂' : '▸'} ${s.detail.details}`} plain onPress={toggleOf(a)} />
              </Box>
            )}
          </Box>
        )
      }
      const shownDone = p.isDoneCollapsed ? [] : doneGroups
      const lines =
        1 + (isEmpty ? 1 : 0) + (running.length > 0 ? 1 : 0) + (finished.length > 0 ? 1 : 0) + (planned.length > 0 ? 1 : 0) + headLines(runGroups) + headLines(shownDone)
      const shownRuns = [...running, ...(p.isDoneCollapsed ? [] : finished)]
      const cards = shownRuns.filter(a => isOpenRun(p, a.id)).reduce((h, a) => h + detailHeight(detailOf(a)), 0)
      const gridH = headerHeight(title) + lines * LINE_H + shownRuns.length * 66 + planned.length * 46 + cards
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
              <Box key={`plan-${pl.key}`} flexDirection="column">
                <Svg source={plannedSvg(W, pl)} alt={`${pl.key} ${pl.title}: ${s.isPlanned}`} width={W} height={46} />
                {pl.persona ? hoverTag(ui, personaName(pl.persona, plannedTier(pl)), tierColor(plannedTier(pl)), 5) : null}
              </Box>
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
    const pointer = hasPointer(e.surface)
    const row = (a: AgentRun) => {
      const isOpen = isOpenRun(p, a.id)
      return runRow(ui as Ink, a, at, barW, { isOpen, onToggle: toggleOf(a), pointer, ...(isOpen ? { detail: detailOf(a) } : {}) })
    }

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
                  {pointer && pl.persona ? hoverTag(ui as Ink, personaName(pl.persona, tier), tierColor(tier), 2) : null}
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
