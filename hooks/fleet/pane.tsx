import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { Fleet, FleetRow, Snapshot } from '../../types'
import { MOD_COSTUMES, tierColor } from '../avatar'
import type { Avatar } from '../avatar'
import { glyphOf } from '../costumes'
import { FONT, crab, crabWidth, ctxBar, endText, fitText, fmtCost, mx, startText, svg, textWidth, xml } from '../draw'
import { detailCard, detailRows, hasPointer, hoverName, hoverTag, isOpenRun, personaName, toggleRun } from '../detail'
import { runRow } from '../pane'
import { agentSvg } from '../pane-svg'
import { tierOf } from '../registry'
import { FLEET_DEFAULT, PANEL_DEFAULT, currentRegistry, isRtl, openPane, refreshRegistry, tierOfRun, tr } from '../state'
import { FLEET_PANE, isWaiting, waitingCount } from './reader'

// The fleet pane (`marvin-fleet`, a master's only): one row per child epic, waiting rows
// first and never cut; a row expands into the child's agent rows, drawn read-only with the
// agents pane's own row. Every string from a child's file is data: escaped into the Svg
// (`xml`), plain Text in the terminal, and never handed to a model.

const fleet = atom({ plugin: 'marvin-progress', key: 'fleet' } as const, FLEET_DEFAULT)
const panel = atom({ plugin: 'marvin-progress', key: 'panel' } as const, PANEL_DEFAULT)

/** Rows shown before the rest fold into `+n more`; waiting rows are shown past it. */
export const MAX_SHOWN = 8
const ACCENT = '#8f8cf4'
const WAIT = '#C2410C'
const ROW_H = 76
const SMALL = 0.55

const totals = (rows: readonly FleetRow[]) =>
  rows.reduce((t, r) => ({ done: t.done + (r.snapshot?.tasks.done ?? 0), total: t.total + (r.snapshot?.tasks.total ?? 0) }), { done: 0, total: 0 })

/** The band's fleet text, `Fleet 2 epics · 5/9 · ⚑1 blocked`; '' outside a master. */
export function fleetLabel(f: Fleet): string {
  if (!f.isMaster) return ''
  const s = tr().fleet
  const t = totals(f.rows)
  const n = waitingCount(f.rows)
  return [`${s.pane} ${f.rows.length} ${s.epics}`, `${t.done}/${t.total}`, ...(n ? [`⚑${n} ${s.blocked}`] : [])].join(' · ')
}

/** What the pane lists: every waiting row, then the rest up to MAX_SHOWN; and how many it folded. */
export function shownRows(rows: readonly FleetRow[]): { shown: FleetRow[]; more: number } {
  const waiting = rows.filter(isWaiting)
  const rest = rows.filter(r => !isWaiting(r)).slice(0, Math.max(0, MAX_SHOWN - waiting.length))
  const shown = [...waiting, ...rest]
  return { shown, more: rows.length - shown.length }
}

// A child's crew crab: its costume slug (checked against the closed list) in its tier's colour here.
const crewAvatar = (c: Snapshot['crew'][number]): Avatar => ({
  costume: MOD_COSTUMES.includes(c.avatar) ? c.avatar : 'generic',
  color: tierColor(tierOf(c.persona, '', currentRegistry())),
  motion: 'walk',
})

const stateWord = (r: FleetRow): string => {
  const s = tr().fleet
  if (!r.snapshot) return s.noData
  if (r.stale) return s.stale
  return r.snapshot.state === 'waiting' ? `⚑ ${s.waiting}` : r.snapshot.state === 'working' ? s.working : s.idle
}

// `AOS-12 › build ~1 › PASS`: the active task, its gate and round, its last verdict.
const activeText = (a: Snapshot['active']): string =>
  a ? [a.key, `${a.gate ?? 'support'}${a.round ? ` ${a.round}` : ''}`, ...(a.verdict ? [a.verdict] : [])].join(' › ') : ''

const spendText = (sn: Snapshot): string => `${tr().ctx} ${Math.round(sn.ctx_pct)}% · ≈${fmtCost(sn.est_cost_usd)} ${sn.rate_label}`

const titleOf = (r: FleetRow): string => `${r.epic}${r.snapshot?.epic?.title ? ` · ${r.snapshot.epic.title}` : ''}`

/** What a hover over a child's crew says: each running persona with its tier. */
const crewNames = (sn: Snapshot | null): string =>
  (sn?.crew ?? []).map(c => personaName(c.persona, tierOf(c.persona, '', currentRegistry()))).join(', ')

/** One child epic on the desktop, as one Svg: every child string escaped. */
export function fleetSvg(W: number, r: FleetRow): string {
  const sn = r.snapshot
  const waiting = isWaiting(r)
  const state = stateWord(r)
  const stateW = textWidth(state, 11) + 8
  const title = `${waiting ? '⚑ ' : ''}${titleOf(r)}`
  const spend = sn ? spendText(sn) : ''
  const active = sn ? activeText(sn.active) : ''
  const done = sn?.tasks.done ?? 0
  const total = sn?.tasks.total ?? 0
  const fillW = total ? Math.round((W * Math.min(done, total)) / total) : 0
  const crew = (sn?.crew ?? []).slice(0, Math.max(0, Math.floor((W * 0.4) / 18)))
  const crabs = crew.map((c, i) => crab(mx(W, i * 18, crabWidth(SMALL)), 40, crewAvatar(c), false, !r.stale, SMALL, isRtl())).join('')
  const afterCrabs = crew.length * 18 + (crew.length ? 6 : 0)
  const blocked = waiting && sn?.blocked ? `⚑ ${tr().fleet.waiting}: ${sn.blocked}` : ''
  const counts = `${done}/${total}`
  return svg(
    W,
    ROW_H,
    `<text class="t" ${startText(W, 0, 18)} font-family="${FONT}" font-size="13" font-weight="600"${waiting ? ` fill="${WAIT}"` : ''}>${xml(fitText(title, 13, W - stateW))}</text>
<text ${endText(W, W, 18, true)} font-family="${FONT}" font-size="11"${waiting ? ` fill="${WAIT}"` : ' class="s"'}>${xml(state)}</text>
<text class="s" ${startText(W, 0, 35)} font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${xml(fitText([counts, active].filter(Boolean).join(' · '), 11, Math.max(40, W - textWidth(spend, 11) - 12)))}</text>
${spend ? `<text class="s" ${endText(W, W, 35)} font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${xml(spend)}</text>` : ''}
${crabs}
${blocked ? `<text ${startText(W, afterCrabs, 54)} font-family="${FONT}" font-size="11.5" font-weight="600" fill="${WAIT}">${xml(fitText(blocked, 11.5, W - afterCrabs))}</text>` : ''}
<rect class="k" x="0" y="64" width="${W}" height="4" rx="2"/>${fillW ? `<rect x="${mx(W, 0, fillW)}" y="64" width="${fillW}" height="4" rx="2" fill="${ACCENT}"/>` : ''}
<line class="ln" x1="0" y1="${ROW_H - 0.5}" x2="${W}" y2="${ROW_H - 0.5}"/>`,
  )
}

/** Opens the fleet pane, or brings it forward. */
export async function openFleet($: EngineInterface): Promise<void> {
  await $.ui.open({ id: FLEET_PANE, title: tr().fleet.pane })
}

// The sidebar's pane is marvin's: a mod cannot open another plugin's pane (`$.ui.open`
// opens this plugin's own ids), so the press runs marvin's `/marvin-questions`, which
// toggles it; where that is refused, a toast names the command.
async function showQuestions($: EngineInterface): Promise<void> {
  try {
    await $.command.run({ command: 'marvin-questions' })
  } catch {
    $.ui.toast(tr().fleet.questions)
  }
}

async function toggleRow($: EngineInterface, epic: string): Promise<void> {
  await update($, fleet, f => ({ ...f, expanded: f.expanded === epic ? null : epic }))
}

export function registerFleetPane(on: On): void {
  on('command.run', { command: 'marvin-fleet' }, async ($, e) => {
    const s = tr().fleet
    if (!(await read($, fleet)).isMaster) return { text: s.notMaster }
    // `/marvin-fleet open` opens it or brings it forward, without toggling.
    const isOpen = (e.args ?? '').trim() !== 'open' && (await $.ui.panes()).some(p => p.id === FLEET_PANE)
    if (isOpen) {
      await $.ui.close({ id: FLEET_PANE })
      return { text: s.closed }
    }
    await openFleet($)
    return { text: s.opened }
  })

  on('ui.render', { component: 'Pane', requestId: FLEET_PANE }, async ($, e) => {
    const s = tr()
    await refreshRegistry($)
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const f = await read($, fleet)
    const p = await read($, panel)
    const pointer = hasPointer(e.surface)
    const { shown, more } = shownRows(f.rows)
    // A child's run as the agents pane opens it: the child's own rate label, no flow (titles stay the child's).
    const detailOf = (r: FleetRow, a: Snapshot['agents'][number]) => detailRows(a, null, r.snapshot?.updated ?? 0, r.snapshot?.rate_label ?? '')
    const head = fleetLabel(f) || s.fleet.pane
    const header = (
      <Box key="fleet-head" flexDirection="row" justifyContent="space-between" gap={1}>
        <Text bold wrap="truncate-end">
          {head}
        </Text>
        <Button key="marvin-view-session" label={s.fleet.thisSession} plain onPress={() => openPane($)} />
      </Box>
    )
    const footer = [
      more > 0 ? (
        <Text key="fleet-more" dimColor>
          {`+${more} ${s.fleet.more}`}
        </Text>
      ) : null,
      f.dropped.length ? (
        <Text key="fleet-dropped" dimColor wrap="wrap">
          {`${s.fleet.skipped}: ${f.dropped.join(', ')}`}
        </Text>
      ) : null,
    ]
    const buttons = (r: FleetRow) => {
      const n = r.snapshot?.agents.length ?? 0
      const isOpen = f.expanded === r.epic
      return (
        <Box key={`fleet-tools-${r.epic}`} flexDirection="row" gap={1}>
          {n ? <Button key={`fleet-expand-${r.epic}`} label={`${isOpen ? '▾' : isRtl() ? '◂' : '▸'} ${s.fleet.agents} ${n}`} plain onPress={() => toggleRow($, r.epic)} /> : null}
          {r.questions ? <Button key={`fleet-q-${r.epic}`} label={`❓${r.questions}`} plain onPress={() => showQuestions($)} /> : null}
        </Box>
      )
    }
    const childRuns = (r: FleetRow) => (f.expanded === r.epic && r.snapshot ? [...r.snapshot.agents].reverse() : [])

    if (e.surface === 'desktop' && 'Svg' in ui) {
      const { Svg } = ui
      const W = Math.max(240, Math.min(900, (e.props.bodyColumns || 40) * 8 - 8))
      return (
        <Box flexDirection="column" gap={1}>
          {header}
          {f.rows.length === 0 ? <Text dimColor>{s.fleet.empty}</Text> : null}
          {shown.map(r => (
            <Box key={`fleet-row-${r.epic}`} flexDirection="column">
              <Box key={`fleet-head-${r.epic}`} flexDirection="column">
                <Svg source={fleetSvg(W, r)} alt={[titleOf(r), stateWord(r)].join(': ')} width={W} height={ROW_H} />
                {crewNames(r.snapshot) ? hoverTag(ui, crewNames(r.snapshot), ACCENT, 0, 2) : null}
              </Box>
              {buttons(r)}
              {childRuns(r).map(a => {
                const key = `fleet-detail-${a.id}`
                const isOpen = isOpenRun(p, a.id)
                return (
                  <Box key={`fleet-run-${a.id}`} flexDirection="column">
                    <Svg source={agentSvg(W, a, r.snapshot?.updated ?? 0)} alt={`${a.type}: ${a.status}`} width={W} height={66} />
                    {hoverTag(ui, hoverName(a), tierColor(tierOfRun(a)), 5)}
                    {isOpen ? (
                      detailCard(ui, a, detailOf(r, a), { toggle: <Button key={key} label={`▾ ${s.detail.hide}`} plain onPress={() => toggleRun($, a.id)} />, svg: Svg, width: W })
                    ) : (
                      <Box position="absolute" top={0} {...(isRtl() ? { left: 0 } : { right: 0 })} display="none" hover={{ display: 'flex' }}>
                        <Button key={key} label={`${isRtl() ? '◂' : '▸'} ${s.detail.details}`} plain onPress={() => toggleRun($, a.id)} />
                      </Box>
                    )}
                  </Box>
                )
              })}
            </Box>
          ))}
          {footer}
        </Box>
      )
    }

    const cols = Math.max(24, e.props.bodyColumns || 40)
    const barW = Math.max(6, Math.min(20, cols - 34))
    return (
      <Box flexDirection="column">
        {header}
        {f.rows.length === 0 ? <Text dimColor>{s.fleet.empty}</Text> : null}
        {shown.map(r => {
          const sn = r.snapshot
          const waiting = isWaiting(r)
          const done = sn?.tasks.done ?? 0
          const total = sn?.tasks.total ?? 0
          const active = sn ? activeText(sn.active) : ''
          return (
            <Box key={`fleet-row-${r.epic}`} flexDirection="column" marginTop={1}>
              {pointer && crewNames(sn) ? hoverTag(ui, crewNames(sn), ACCENT, 2) : null}
              <Box flexDirection="row" gap={1}>
                <Text bold wrap="truncate-end" color={waiting ? WAIT : undefined}>
                  {(waiting ? '⚑ ' : '') + titleOf(r)}
                </Text>
                <Text dimColor={!waiting} color={waiting ? WAIT : undefined}>
                  {stateWord(r)}
                </Text>
              </Box>
              {sn ? (
                <Text wrap="truncate-end">
                  {'  '}
                  <Text color={ACCENT}>{ctxBar(total ? (100 * Math.min(done, total)) / total : 0, barW)}</Text>
                  <Text dimColor>{` ${done}/${total}${active ? ` · ${active}` : ''}`}</Text>
                </Text>
              ) : null}
              {sn ? (
                <Text wrap="truncate-end">
                  {'  '}
                  {sn.crew.map((c, i) => (
                    <Text key={`crew-${i}`} color={crewAvatar(c).color}>
                      {glyphOf(crewAvatar(c).costume)}
                    </Text>
                  ))}
                  <Text dimColor>{`${sn.crew.length ? ' ' : ''}${spendText(sn)}`}</Text>
                </Text>
              ) : null}
              {waiting && sn?.blocked ? (
                <Text color={WAIT} bold wrap="truncate-end">
                  {`  ⚑ ${s.fleet.waiting}: ${sn.blocked}`}
                </Text>
              ) : null}
              {buttons(r)}
              {childRuns(r).map(a => {
                const isOpen = isOpenRun(p, a.id)
                return runRow(ui, a, sn?.updated ?? 0, barW, {
                  isOpen,
                  onToggle: () => toggleRun($, a.id),
                  toggleKey: `fleet-detail-${a.id}`,
                  pointer,
                  ...(isOpen ? { detail: detailOf(r, a) } : {}),
                })
              })}
            </Box>
          )
        })}
        {footer}
      </Box>
    )
  })
}
