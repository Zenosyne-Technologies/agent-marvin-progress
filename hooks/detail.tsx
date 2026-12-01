import { atom, update } from 'claude-code'
import type { Elements, EngineInterface, RenderChildren } from 'claude-code'

import type { AgentRun, Flow, Panel } from '../types'
import { tierColor } from './avatar'
import { LINE_H, ctxBar, ctxOf, elapsed, fmtCost, fmtTime, fmtTokens, progressOf, runModel, xml } from './draw'
import { PANEL_DEFAULT, isRtl, tierOfRun, tierWord, tr } from './state'

// What a card says beyond its row: the name a hover reveals over a crab, and the detail
// card a press opens. Only what the mod already knows about a run; nothing from the brief
// but its own run-report path (the spec keeps run-report contents and brief text out).

const panel = atom({ plugin: 'marvin-progress', key: 'panel' } as const, PANEL_DEFAULT)

/** The most detail cards kept open at once; the oldest closes first. */
export const MAX_OPEN = 20

/** The surfaces with a pointer, where a hover reveals a name; the terminal has none. */
export const hasPointer = (surface: string): boolean => surface === 'desktop' || surface === 'mobile'

/** `marvin:developer · heavy`: a persona and its tier; the tier left out where none is known (`other`). */
export const personaName = (persona: string, tier: string): string => (tier === 'other' ? persona : `${persona} · ${tierWord(tier)}`)

/** `marvin:validator-security · heavy`: what a hover over a run's crab says. */
export const hoverName = (a: AgentRun): string => personaName(a.type, tierOfRun(a))

export const isOpenRun = (p: Panel, id: string): boolean => (p.openRuns ?? []).includes(id)

/** Opens a run's card, or closes it when open. */
export async function toggleRun($: EngineInterface, id: string): Promise<void> {
  await update($, panel, p => {
    const open = p.openRuns ?? []
    const next = open.includes(id) ? open.filter(x => x !== id) : [...open, id].slice(-MAX_OPEN)
    return { ...p, openRuns: next }
  })
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** A time of day on the person's own clock, `14:02:07`. */
export const fmtClock = (ms: number): string => {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export type DetailRow = { key: string; label: string; value: string; color?: string; bar?: number }

/**
 * The card's rows, in order: task, dispatch, gate, persona, model, steps, time, spend and
 * report. A row with nothing to say is left out.
 */
export function detailRows(a: AgentRun, f: Flow | null, at: number, rateLabel: string): DetailRow[] {
  const s = tr()
  const d = s.detail
  const tier = tierOfRun(a)
  const color = tierColor(tier)
  const rows: DetailRow[] = []
  if (a.link) {
    const title = f?.tasks.find(t => t.key === a.link?.key)?.title
    rows.push({ key: 'task', label: d.task, value: `${a.link.key}${title ? ` · ${title}` : ''}` })
  } else if (a.isUnlinked) {
    rows.push({ key: 'task', label: d.task, value: s.unlinked })
  }
  if (a.description) rows.push({ key: 'dispatch', label: d.dispatch, value: a.description })
  if (a.link) {
    const gate: string[] = [a.gate ?? d.support]
    if (a.link.rung) gate.push(`${s.rung} ${a.link.rung}`)
    gate.push(a.isRoundLocal ? `~${a.round}` : `r${a.round}`)
    if (a.verdict) gate.push(`${s.verdict} ${a.verdict}`)
    rows.push({ key: 'gate', label: d.gate, value: gate.join(' · ') })
  } else if (a.round > 1) {
    rows.push({ key: 'gate', label: d.gate, value: `${s.round} ${a.round}` })
  }
  rows.push({ key: 'persona', label: d.persona, value: hoverName(a), color })
  rows.push({ key: 'model', label: d.model, value: runModel(a) })
  const progress = progressOf(a)
  const steps = a.stepTotal ? `${a.stepDone ?? 0}/${a.stepTotal}${a.stepNote ? ` · ${a.stepNote}` : ''}` : d.noSteps
  rows.push({ key: 'steps', label: d.steps, value: steps, ...(progress === null ? {} : { bar: progress, color }) })
  const took = `${a.status === 'running' ? d.running : d.took} ${fmtTime(elapsed(a, at))}`
  rows.push({ key: 'time', label: d.time, value: `${d.started} ${fmtClock(a.startedAt)} · ${took}` })
  rows.push({
    key: 'spend',
    label: d.spend,
    value: `${s.ctx} ${ctxOf(a)}% · ${fmtTokens(a.tokens)} ${s.tokensWord} · ≈${fmtCost(a.costUsd)}${rateLabel ? ` ${rateLabel}` : ''}`,
  })
  if (a.reportPath) rows.push({ key: 'report', label: d.report, value: a.reportPath })
  return rows
}

/**
 * How tall an open card stands on the desktop, so the pane's grid makes room for it: a line
 * a row, its head, border and margin, and a whole line for the step bar when it has one.
 */
export const detailHeight = (rows: readonly DetailRow[]): number => (rows.length + 4 + (rows.some(r => r.bar !== undefined) ? 1 : 0)) * LINE_H

type Ui = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button'>
type SvgEl = Elements['desktop']['Svg']

/**
 * The name a hover reveals over a crab: a chip in the crab's tier colour, drawn
 * `display: "none"` and absolutely placed, so showing it moves nothing. Its parent must
 * be a keyed Box (the hover scope). `left` is in cells from the parent's leading edge.
 */
export function hoverTag(ui: Ui, text: string, color: string, left = 0, top = 0) {
  const { Box, Text } = ui
  const side = isRtl() ? { right: left } : { left }
  return (
    <Box position="absolute" top={top} {...side} display="none" hover={{ display: 'flex' }} backgroundColor={color} paddingX={1}>
      <Text color="#ffffff" bold wrap="truncate-end">
        {text}
      </Text>
    </Box>
  )
}

const barSvg = (W: number, ratio: number, color: string): string => {
  const fill = Math.round(W * Math.max(0, Math.min(1, ratio)))
  const x = isRtl() ? W - fill : 0
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="6" viewBox="0 0 ${W} 6"><rect width="${W}" height="6" rx="3" fill="#8a8a8a" fill-opacity="0.25"/><rect x="${x}" width="${fill}" height="6" rx="3" fill="${xml(color)}"/></svg>`
}

/**
 * A run's open card. `toggle` (the desktop's) heads it with its `▾ Hide`; elsewhere the
 * row itself is the press. `svg` draws the step bar as a drawing; without it, in cells.
 */
export function detailCard(ui: Ui, a: AgentRun, rows: readonly DetailRow[], opts: { toggle?: RenderChildren; svg?: SvgEl; width?: number } = {}) {
  const { Box, Text } = ui
  const Svg = opts.svg
  const color = tierColor(tierOfRun(a))
  const labelW = Math.max(...rows.map(r => [...r.label].length)) + 1
  // Hebrew mirrors the card: labels and the toggle on the right, values toward the left.
  const row = isRtl() ? 'row-reverse' : 'row'
  return (
    <Box key={`detail-${a.id}`} flexDirection="column" borderStyle="round" borderColor={color} paddingX={1} marginBottom={1}>
      {opts.toggle ? (
        <Box key={`detail-head-${a.id}`} flexDirection={row} justifyContent="space-between" gap={1}>
          <Text bold wrap="truncate-end">
            {hoverName(a)}
          </Text>
          {opts.toggle}
        </Box>
      ) : null}
      {rows.map(r => (
        <Box key={`detail-${a.id}-${r.key}`} flexDirection="column">
          <Box flexDirection={row} gap={1}>
            <Box width={labelW} flexShrink={0}>
              <Text dimColor>{r.label}</Text>
            </Box>
            <Text color={r.key === 'persona' ? r.color : undefined} wrap="truncate-end">
              {r.value}
            </Text>
          </Box>
          {r.bar === undefined ? null : Svg ? (
            <Svg source={barSvg(Math.max(60, (opts.width ?? 240) - 40), r.bar, r.color ?? color)} alt={`${Math.round(r.bar * 100)}%`} width={Math.max(60, (opts.width ?? 240) - 40)} height={6} />
          ) : (
            <Text color={r.color ?? color}>{`${' '.repeat(labelW + 1)}${ctxBar(r.bar * 100, 16)}`}</Text>
          )}
        </Box>
      ))}
    </Box>
  )
}
