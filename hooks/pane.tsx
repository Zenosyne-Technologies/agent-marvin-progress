import { atom, read, update } from 'claude-code'
import type { Elements, On } from 'claude-code'

import type { AgentRun, FleetRow, Flow, Panel, PlannedTask } from '../types'
import { STATUS_GLYPH, cells, ctxBar, ctxOf, elapsed, fmtCost, fmtTime, fmtTokens, progressOf } from './draw'
import { tierColor } from './avatar'
import { glyphOf } from './costumes'
import { flowTitle, gateStages, gateStrip, knownKeys, runKey } from './flow'
import { PLANNED_H, agentSvg, avatarOfRun, compactSvg, drawerSvg, fitMeta, groupHeadSvg, headerHeight, headerSvg, metaVariants, nameOf, plannedAvatar, plannedHead, plannedSvg, plannedTier, plannedVariants, rowAlt, runHeight, spendByTier, stepText, tierHead, totals } from './pane-svg'
import { detailCard, detailRows, isOpenRun, toggleRun } from './detail'
import type { DetailRow } from './detail'
import { totalLabel } from './pricing'
import { FLEET_DEFAULT, PANEL_DEFAULT, PRICING_DEFAULT, fleetTitle, isRtl, refreshRegistry, tierOfRun, tierWord, tr } from './state'

// The agents pane: Running, Planned and Done (collapsible). Marvin runs group under their
// issue key with the key's gate strip; a `marvin:*` run with no own run path groups as
// unlinked under its tier; any other subagent is listed as it is, with no group. Under
// `mode=sub` the orchestrator's Running section adds, after its own runs, each unit's live
// runs under a heading per unit, read from the unit's status file: drawn as data, read-only,
// never shown to the model.

const flow = atom({ plugin: 'marvin-progress', key: 'flow' } as const, null)
const agents = atom({ plugin: 'marvin-progress', key: 'agents' } as const, [])
const panel = atom({ plugin: 'marvin-progress', key: 'panel' } as const, PANEL_DEFAULT)
const now = atom({ plugin: 'marvin-progress', key: 'now' } as const, 0)
const pricing = atom({ plugin: 'marvin-progress', key: 'pricing' } as const, PRICING_DEFAULT)
const fleet = atom({ plugin: 'marvin-progress', key: 'fleet' } as const, FLEET_DEFAULT)

type Group = { id: string; head: string; strip: string; runs: AgentRun[]; key?: string; title?: string; isClosed?: boolean }

const groupsOf = (runs: readonly AgentRun[], all: readonly AgentRun[], f: Flow | null): Group[] => {
  const s = tr()
  const out = new Map<string, Group>()
  for (const r of runs) {
    let g: Group
    if (r.link) {
      const k = r.link.key
      const title = f?.tasks.find(t => t.key === k)?.title
      const closed = f?.closed.includes(k) ? ` · ${s.isClosed} ✓` : ''
      g = out.get(`k:${k}`) ?? { id: `k:${k}`, head: `${k}${title ? ` · ${title}` : ''}${closed}`, strip: gateStrip(all, k), runs: [], key: k, title: title ?? '', isClosed: !!closed }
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

/** Each unit's running runs (its status file's newest 30), a group per unit that has any, in the rows' order. */
export function unitGroups(rows: readonly FleetRow[]): { key: string; runs: AgentRun[] }[] {
  return rows.flatMap(r => {
    const runs = (r.snapshot?.agents ?? []).filter(a => a.status === 'running').reverse()
    return runs.length ? [{ key: r.epic, runs }] : []
  })
}

/** A unit's heading: `AOS-12 · Parser unit · sub-session`. */
const unitHead = (r: FleetRow | undefined, key: string): string => [key, r?.snapshot?.epic?.title, tr().fleet.unit].filter(Boolean).join(' · ')

const plannedOf = (f: Flow | null, list: readonly AgentRun[]): PlannedTask[] => {
  if (!f || f.isFinished) return []
  const known = knownKeys(f)
  return f.tasks.filter(t => !f.closed.includes(t.key) && !list.some(a => runKey(a, known) === t.key))
}

type Ink = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button'>

/**
 * How a run's text rows behave: with `onToggle` the title line is a Button that opens
 * the detail card (`detail`, drawn while `isOpen`). `cols` is the row's width in cells,
 * which the tier line fits itself to.
 */
export type RowOpts = { isOpen?: boolean; onToggle?: () => unknown; toggleKey?: string; detail?: readonly DetailRow[]; cols?: number }

/**
 * A row's second line in text: the persona and tier in the tier's colour, then the fullest
 * meta that fits `cols` (effort dropped first, then the model), cut at its end past that.
 */
export function tierLine(ui: Pick<Ink, 'Text'>, head: string, variants: readonly string[][], color: string, cols: number) {
  const { Text } = ui
  const room = cols - 2 - cells(head) - 3
  const meta = fitMeta(variants, m => cells(m.join(' · ')) <= room).join(' · ')
  return (
    <Text wrap="truncate-end">
      {'  '}
      <Text color={color}>{head}</Text>
      {meta ? <Text dimColor>{` · ${meta}`}</Text> : null}
    </Text>
  )
}

/** One run's rows in text (terminal, mobile); the fleet pane draws a child's runs with it too. */
export function runRow(ui: Ink, a: AgentRun, at: number, barW: number, o: RowOpts = {}) {
  const s = tr()
  const { Box, Text, Button } = ui
  const tier = tierOfRun(a)
  const color = tierColor(tier)
  const av = avatarOfRun(a)
  const ctx = ctxOf(a)
  const progress = progressOf(a)
  const stepped = stepText(a, ' ')
  const steps = stepped ? `${stepped} · ` : ''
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
      {tierLine(ui, tierHead(a), metaVariants(a), color, o.cols ?? Number.POSITIVE_INFINITY)}
      <Text wrap="truncate-end">
        {'  '}
        {a.status !== 'running' ? null : progress === null ? <Text dimColor>{ctxBar(ctx, barW)}</Text> : <Text color={color}>{ctxBar(progress * 100, barW)}</Text>}
        <Text dimColor>
          {' '}
          {steps}
          {s.ctx} {ctx}% · {fmtTokens(a.contextTokens)} ≈{fmtCost(a.costUsd)} {fmtTime(elapsed(a, at))}
        </Text>
      </Text>
      {o.isOpen && o.detail ? detailCard(ui, a, o.detail) : null}
    </Box>
  )
}

/**
 * What a run's desktop drawer lists: only what its row does not already say. The row shows the
 * dispatch, persona, steps and (while it runs) the model; the drawer the task, gate, time, spend
 * and report, and the model once the row has folded to its ledger line.
 */
export const drawerRows = (a: AgentRun, rows: readonly DetailRow[]): DetailRow[] =>
  rows.filter(r => ['task', 'gate', 'time', 'spend', 'report'].includes(r.key) || (r.key === 'model' && a.status !== 'running'))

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
    // The pane's title says "Agents"; inside, only the milestone and epic, kept when the epic closes.
    const title = f ? flowTitle(f) : ''

    // In a fleet master the header toggles between this session and the fleet (its own pane).
    const fl = await read($, fleet)
    const isMaster = fl.isMaster
    const fleetWord = fl.mode === 'sub' ? s.fleet.sub : s.fleet.pane
    // Under `mode=sub`: each unit's live runs, after this session's own.
    const units = isMaster && fl.mode === 'sub' ? unitGroups(fl.rows) : []
    const rowOfUnit = (key: string) => fl.rows.find(r => r.epic === key)
    const unitAt = (key: string) => rowOfUnit(key)?.snapshot?.updated ?? at
    const unitRuns = units.reduce((n, u) => n + u.runs.length, 0)
    const openFleet = () => $.ui.open({ id: 'marvin-fleet', title: fleetTitle(fl, f?.milestone ?? '') }).then(() => undefined)
    const toggleCompact = (
      <Box key="tools" flexDirection="row" gap={1}>
        {isMaster ? <Button key="marvin-view-fleet" label={fleetWord} plain onPress={openFleet} /> : null}
        <Button key="compact" label={p.isCompact ? s.expand : s.collapse} plain onPress={() => update($, panel, prev => ({ ...prev, isCompact: !prev.isCompact }))} />
        {/* The cost tile says only "Cost (est.)"; which rates priced it reads here. */}
        {e.surface === 'desktop' && !p.isCompact ? <Text dimColor wrap="truncate-end">{label}</Text> : null}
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
    const isEmpty = list.length === 0 && planned.length === 0 && unitRuns === 0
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
      // The controls on their own line, at the trailing edge: Collapse (and Fleet in a master).
      const toolbar = (
        <Box key="tools" flexDirection={isRtl() ? 'row-reverse' : 'row'} justifyContent="flex-end" gap={1}>
          {isMaster ? <Button key="marvin-view-fleet" label={fleetWord} plain onPress={openFleet} /> : null}
          <Button key="compact" label={p.isCompact ? s.expand : s.collapse} plain onPress={() => update($, panel, prev => ({ ...prev, isCompact: !prev.isCompact }))} />
        </Box>
      )
      if (p.isCompact) {
        return (
          <Box flexDirection="column" gap={1} alignItems={align}>
            <Svg source={compactSvg(W, list, planned, t)} alt={`${list.length} ${s.agentsCount}, ${summary}`} width={W} height={32} />
            {toolbar}
          </Box>
        )
      }
      // Every row carries its press, always in view at its top trailing corner: no hover reveals it.
      const rowOf = (a: AgentRun, word: string) => {
        const key = `marvin-detail-${a.id}`
        const isOpen = isOpenRun(p, a.id)
        const label = isOpen ? `▾ ${s.detail.hide}` : a.status === 'running' ? `${isRtl() ? '◂' : '▸'} ${s.detail.details}` : isRtl() ? '◂' : '▸'
        const drawer = isOpen ? drawerSvg(W, a, drawerRows(a, detailOf(a))) : null
        return (
          <Box key={`agent-${a.id}`} flexDirection="column">
            <Box key={`agent-row-${a.id}`} flexDirection="column">
              <Svg source={agentSvg(W, a, at)} alt={rowAlt(a, at, word)} width={W} height={runHeight(a)} />
              <Box position="absolute" top={0} {...(isRtl() ? { left: 1 } : { right: 1 })}>
                <Button key={key} label={label} plain onPress={toggleOf(a)} />
              </Box>
            </Box>
            {drawer ? <Svg key={`drawer-${a.id}`} source={drawer.svg} alt={`${nameOf(a)}: ${drawerRows(a, detailOf(a)).map(r => `${r.label} ${r.value}`).join(', ')}`} width={W} height={drawer.height} /> : null}
          </Box>
        )
      }
      // An issue's head is drawn: key, title and its gate pipeline; an unlinked group keeps its text head.
      const headOf = (g: Group) =>
        g.key ? (
          <Svg key={`h-${g.id}`} source={groupHeadSvg(W, g.key, g.title ?? '', gateStages(list, g.key), !!g.isClosed, `${g.head}: ${g.strip}`)} alt={`${g.head}: ${g.strip}`} width={W} height={30} />
        ) : (
          head(g)
        )
      const section = (k: string, text: string) => (
        <Box key={k} marginTop={1}>
          <Text bold dimColor>
            {text}
          </Text>
        </Box>
      )
      const shownDone = p.isDoneCollapsed ? [] : doneGroups
      return (
        <Box flexDirection="column" alignItems={align}>
          <Svg
            key="header"
            source={headerSvg(W, title, t, spendByTier(list), label, !!f?.isFinished)}
            alt={title ? `${title}: ${summary}` : summary}
            width={W}
            height={headerHeight(title)}
          />
          {toolbar}
          {isEmpty && <Text dimColor>{s.empty}</Text>}
          {running.length + unitRuns > 0 && section('sec-running', `${s.running} · ${running.length + unitRuns}`)}
          {runGroups.flatMap(g => [headOf(g), ...g.runs.map(a => rowOf(a, s.isRunning))])}
          {units.flatMap(u => [
            <Box key={`unit-h-${u.key}`} marginTop={1}>
              <Text bold wrap="truncate-end">
                {unitHead(rowOfUnit(u.key), u.key)}
              </Text>
            </Box>,
            ...u.runs.map(a => <Svg key={`unit-run-${u.key}-${a.id}`} source={agentSvg(W, a, unitAt(u.key))} alt={rowAlt(a, unitAt(u.key), s.isRunning)} width={W} height={runHeight(a)} />),
          ])}
          {planned.length > 0 && section('sec-planned', `${s.planned} · ${planned.length}`)}
          {planned.map(pl => (
            <Svg key={`plan-${pl.key}`} source={plannedSvg(W, pl)} alt={`${pl.key} ${pl.title}: ${plannedHead(pl)}, ${s.isPlanned}`} width={W} height={PLANNED_H} />
          ))}
          {finished.length > 0 && <Box key="sec-done" marginTop={1}>{toggleDone}</Box>}
          {shownDone.flatMap(g => [headOf(g), ...g.runs.map(a => rowOf(a, s.isFinished))])}
        </Box>
      )
    }

    // Terminal: the same content in text rows.
    const cols = Math.max(24, e.props.bodyColumns || 40)
    const barW = Math.max(6, Math.min(20, cols - 34))
    const row = (a: AgentRun) => {
      const isOpen = isOpenRun(p, a.id)
      return runRow(ui as Ink, a, at, barW, { isOpen, onToggle: toggleOf(a), cols, ...(isOpen ? { detail: detailOf(a) } : {}) })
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
            {running.length + unitRuns > 0 && <Text dimColor>{`${s.running} · ${running.length + unitRuns}`}</Text>}
            {runGroups.flatMap(g => [head(g), ...g.runs.map(row)])}
            {units.flatMap(u => [
              <Text key={`unit-h-${u.key}`} bold wrap="truncate-end">
                {unitHead(rowOfUnit(u.key), u.key)}
              </Text>,
              ...u.runs.map(a => (
                <Box key={`unit-run-${u.key}-${a.id}`} flexDirection="column">
                  {runRow(ui as Ink, a, unitAt(u.key), barW, { cols })}
                </Box>
              )),
            ])}
            {planned.length > 0 && <Text dimColor>{`${s.planned} · ${planned.length}`}</Text>}
            {planned.map(pl => {
              const tier = plannedTier(pl)
              const av = plannedAvatar(pl)
              return (
                <Box key={`plan-${pl.key}`} flexDirection="column" marginBottom={1}>
                  <Text dimColor wrap="truncate-end">
                    <Text color={av.color}>{glyphOf(av.costume)}</Text> {pl.key} · {pl.title} ◷
                  </Text>
                  {tierLine(ui as Ink, plannedHead(pl), plannedVariants(pl), tierColor(tier), cols)}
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
