import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, PaneOpenArgs } from 'claude-code'

import type { AgentRun, Flow } from '../types'
import { liveRuns, lastLabel } from './band'
import { resolveAvatar, tierColor } from './avatar'
import { CRAB_SCALE, FONT, crab, crabWidth, fitText, mx, startText, endText, svg, textWidth, xml } from './draw'
import { flowLabel, flowTitle, knownKeys, runKey } from './flow'
import { glyphOf } from './costumes'
import { bare, personaName } from './pane-svg'
import { FLEET_DEFAULT, PANEL_DEFAULT, currentRegistry, marvinSession, openPane, refreshRegistry, tierOfRun, tr } from './state'
import { openFleet } from './fleet/pane'

// The Marvin widget (0.3.1): a small pane the desktop app seats in its session rail or a
// corner (`placement: 'widget'`), as the kit's Questions pane does. A glance at the session:
// the conductor and "Marvin is active", the epic with its `x/y` and a dot per task (or idle
// and the epic last finished), the running agents, and buttons to the agents pane and, in a
// fleet master, the fleet view. Opened by itself once per session, in a Marvin session drawn
// only on the desktop: a terminal has no widget seat, so nothing opens there.

const flow = atom({ plugin: 'marvin-progress', key: 'flow' } as const, null)
const agents = atom({ plugin: 'marvin-progress', key: 'agents' } as const, [])
const panel = atom({ plugin: 'marvin-progress', key: 'panel' } as const, PANEL_DEFAULT)
const fleet = atom({ plugin: 'marvin-progress', key: 'fleet' } as const, FLEET_DEFAULT)

export const WIDGET = 'marvin-widget'

const ACCENT = '#8f8cf4'
const GREEN = '#3B9C5F'
const MAX_AGENTS = 3

/**
 * The widget's open: asks for the widget seat. An engine before 2.1.330 names no seat a widget
 * (its typings lack the word), drops it, and opens an ordinary pane.
 */
export const widgetOpening = (): PaneOpenArgs => ({ id: WIDGET, title: tr().marvin, ...{ placement: 'widget' } }) as PaneOpenArgs

/** Opens the widget once per session, in a Marvin session whose only surfaces are the desktop app's. */
export async function offerWidget($: EngineInterface): Promise<boolean> {
  if (!(await marvinSession($))) return false
  // A host that cannot say which surfaces draw is treated as having no desktop: nothing opens.
  const surfaces: readonly string[] = await $.session.surfaces().catch(() => [])
  if (!surfaces.includes('desktop') || surfaces.includes('terminal')) return false
  if ((await read($, panel)).isWidgetOffered) return false
  await update($, panel, p => ({ ...p, isWidgetOffered: true }))
  // Not awaited: a slow or refused open must not hold the session start or the attach.
  void $.ui.open(widgetOpening()).then(undefined, () => undefined)
  return true
}

type Glance = {
  title: string
  label: string
  isIdle: boolean
  last: string
  dots: string[]
  running: AgentRun[]
  /** Each running run's task, by run id, matched as everywhere else (`runKey`). */
  keyOf: Record<string, string>
}

export function glanceOf(f: Flow | null, list: readonly AgentRun[]): Glance {
  const live = liveRuns(list, f)
  const isIdle = !f || (f.isFinished && live.length === 0)
  const known = knownKeys(f)
  const dots = f && !isIdle ? f.tasks.slice(0, 24).map(t => (f.closed.includes(t.key) ? GREEN : list.some(a => runKey(a, known) === t.key) ? ACCENT : '')) : []
  const keyOf = Object.fromEntries(live.map(a => [a.id, runKey(a, known) ?? '']))
  return { title: f && !isIdle ? flowTitle(f) : '', label: f && !isIdle ? flowLabel(f, tr().done) : '', isIdle, last: f?.isFinished ? lastLabel(f) : '', dots, running: live, keyOf }
}

const runName = (a: AgentRun): string => (a.link ? `${a.link.persona}` : bare(a.type) || a.description)

/** The widget's drawing on the desktop: header, the epic line and its dots, the running agents. */
export function widgetSvg(W: number, g: Glance): { svg: string; height: number } {
  const s = tr()
  const conductor = resolveAvatar('', 'orchestrator', currentRegistry())
  const cw = crabWidth(CRAB_SCALE * 0.8)
  const x = cw + 10
  const parts: string[] = []
  parts.push(crab(mx(W, 0, cw), 2, conductor, false, !g.isIdle, CRAB_SCALE * 0.8, false))
  parts.push(`<text class="t" ${startText(W, x, 17)} font-family="${FONT}" font-size="13" font-weight="600" data-active="1">${xml(s.widget.active)}</text>`)
  parts.push(`<circle${g.isIdle ? '' : ' class="live"'} cx="${mx(W, x + textWidth(s.widget.active, 13) + 9)}" cy="12.5" r="3.2" fill="${g.isIdle ? '#9a9a96' : GREEN}"/>`)
  let y = 42
  if (g.isIdle) {
    const line = [s.tasks.idle, g.last ? `${s.tasks.last}: ${g.last}` : ''].filter(Boolean).join(' · ')
    parts.push(`<text class="s" ${startText(W, 0, y)} font-family="${FONT}" font-size="12">${xml(fitText(line, 12, W))}</text>`)
    y += 8
  } else {
    const labelW = g.label ? textWidth(g.label, 12.5) + 8 : 0
    parts.push(`<text class="t" ${startText(W, 0, y)} font-family="${FONT}" font-size="12" font-weight="500">${xml(fitText(g.title || s.marvin, 12, W - labelW))}</text>`)
    if (g.label) parts.push(`<text ${endText(W, W, y)} font-family="${FONT}" font-size="12.5" font-weight="700" font-variant-numeric="tabular-nums" fill="${ACCENT}">${xml(g.label)}</text>`)
    const gap = Math.min(7, W / Math.max(1, g.dots.length))
    g.dots.forEach((c, i) => parts.push(`<circle${c ? '' : ' class="k"'} cx="${mx(W, 2.2 + i * gap).toFixed(1)}" cy="${y + 11}" r="2.2"${c ? ` fill="${c}"` : ''}/>`))
    y += g.dots.length ? 24 : 8
  }
  const shown = g.running.slice(0, MAX_AGENTS)
  for (const a of shown) {
    y += 16
    const color = tierColor(tierOfRun(a))
    const step = a.stepTotal ? `${a.stepDone ?? 0}/${a.stepTotal}` : ''
    const key = g.keyOf[a.id] ?? ''
    const right = [key, step].filter(Boolean).join(' · ')
    const rightW = right ? textWidth(right, 11) + 6 : 0
    parts.push(`<g data-agent="${xml(a.id)}"><circle class="live" cx="${mx(W, 4)}" cy="${y - 4}" r="3" fill="${color}"/>
<text ${startText(W, 13, y)} font-family="${FONT}" font-size="11.5" fill="${color}">${xml(fitText(personaName(runName(a), tierOfRun(a)), 11.5, W - 13 - rightW))}</text>
${right ? `<text class="m" ${endText(W, W, y)} font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${xml(right)}</text>` : ''}</g>`)
  }
  if (g.running.length > shown.length) {
    y += 15
    parts.push(`<text class="m" ${startText(W, 13, y)} font-family="${FONT}" font-size="11">+${g.running.length - shown.length} ${s.tasks.more}</text>`)
  }
  const height = y + 8
  return { svg: svg(W, height, parts.join('\n')), height }
}

export function registerWidget(on: On): void {
  // A desktop app attaching later (a session started headless or in another client) gets the widget then.
  on('session.attach', async ($, e, next) => {
    const out = await next(e)
    if (e.surface === 'desktop') await offerWidget($)
    return out
  })

  on('ui.render', { component: 'Pane', requestId: WIDGET }, async ($, e) => {
    const s = tr()
    await refreshRegistry($)
    const g = glanceOf(await read($, flow), await read($, agents))
    const fl = await read($, fleet)
    const isMaster = fl.isMaster
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const buttons = (
      <Box key="marvin-widget-buttons" flexDirection="row" gap={1}>
        <Button key="marvin-widget-agents" label={s.widget.agents} plain onPress={() => openPane($)} />
        {isMaster ? <Button key="marvin-widget-fleet" label={fl.mode === 'sub' ? s.fleet.sub : s.fleet.pane} plain onPress={() => openFleet($).then(() => undefined)} /> : null}
      </Box>
    )
    if (e.surface !== 'terminal' && 'Svg' in ui) {
      const { Svg } = ui
      const W = Math.max(180, Math.min(420, (e.props.bodyColumns || 36) * 8 - 8))
      const d = widgetSvg(W, g)
      const alt = [s.widget.active, g.isIdle ? s.tasks.idle : `${g.title} ${g.label}`, `${g.running.length} ${s.tasks.running}`].join(', ')
      return (
        <Box flexDirection="column" gap={1}>
          <Box key="marvin-widget-glance" flexDirection="column">
            <Svg source={d.svg} alt={alt} width={W} height={d.height} />
          </Box>
          {buttons}
        </Box>
      )
    }
    // Text (the terminal, a surface without drawings): the same glance in rows.
    const conductor = resolveAvatar('', 'orchestrator', currentRegistry())
    return (
      <Box flexDirection="column">
        <Box key="marvin-widget-glance" flexDirection="column">
          <Text>
            <Text color={conductor.color}>{glyphOf(conductor.costume)}</Text>
            <Text bold>{` ${s.widget.active}`}</Text>
          </Text>
          {g.isIdle ? (
            <Text dimColor wrap="truncate-end">
              {[s.tasks.idle, g.last ? `${s.tasks.last}: ${g.last}` : ''].filter(Boolean).join(' · ')}
            </Text>
          ) : (
            <Text wrap="truncate-end">
              {g.title}
              <Text color={ACCENT} bold>{` ${g.label}`}</Text>
            </Text>
          )}
          {g.running.slice(0, MAX_AGENTS).map(a => (
            <Text key={`w-${a.id}`} wrap="truncate-end" color={tierColor(tierOfRun(a))}>
              {`● ${personaName(runName(a), tierOfRun(a))}${g.keyOf[a.id] ? ` · ${g.keyOf[a.id]}` : ''}${a.stepTotal ? ` · ${a.stepDone ?? 0}/${a.stepTotal}` : ''}`}
            </Text>
          ))}
        </Box>
        {buttons}
      </Box>
    )
  })
}

