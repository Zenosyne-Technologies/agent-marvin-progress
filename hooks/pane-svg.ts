import type { AgentRun, PlannedTask } from '../types'
import { FONT, crab, crabWidth, ctxOf, elapsed, endText, fitText, fmtCost, fmtTime, fmtTokens, inkClass, inkCss, modelName, mx, rowCrab, runModel, startText, statusMark, svg, textWidth, xml } from './draw'
import type { StageMark } from './flow'
import { GENERIC, resolveAvatar, tierColor } from './avatar'
import type { Avatar } from './avatar'
import { plannedModel, tierOf } from './registry'
import { currentRegistry, isRtl, tierOfRun, tierWord, tr } from './state'

// The agents pane's desktop drawings: each row is one SVG, as the band above the prompt is.
// The terminal's rows and the pane's registration are pane.tsx's; the fleet pane draws a
// child's runs with agentSvg too.

export const bare = (type: string): string => type.replace(/^marvin:/, '')

export const plannedTier = (t: PlannedTask): string => (t.persona ? tierOf(t.persona, '', currentRegistry()) : 'other')

// Each crab is its persona's own declaration (avatar.ts); a planned task with no persona is the generic crab.
export const avatarOfRun = (a: AgentRun): Avatar => resolveAvatar(a.type, tierOfRun(a), currentRegistry())
export const plannedAvatar = (t: PlannedTask): Avatar => (t.persona ? resolveAvatar(t.persona, plannedTier(t), currentRegistry()) : GENERIC)

export const totals = (list: readonly AgentRun[], at: number) => {
  const cost = list.reduce((s, a) => s + a.costUsd, 0)
  const tokens = list.reduce((s, a) => s + a.tokens, 0)
  const start = Math.min(...list.map(a => a.startedAt))
  const end = Math.max(...list.map(a => a.endedAt ?? Math.max(at, a.startedAt)))
  return { cost, tokens, time: list.length ? end - start : 0 }
}

// A Marvin run's name is its persona; anything else its description.
export const nameOf = (a: AgentRun): string => {
  if (a.link) return `${a.link.persona}${a.link.slice ? ` · ${a.link.slice}` : ''}`
  return a.type.startsWith('marvin:') && a.isUnlinked ? bare(a.type) : a.description || a.type
}

/** `validator-completion · heavy`: a persona and its tier; the tier left out where none is known (`other`). */
export const personaName = (persona: string, tier: string): string => (tier === 'other' ? persona : `${persona} · ${tierWord(tier)}`)

/**
 * What a run's second line leads with, in its tier's colour: the persona (a Marvin persona
 * bare, any other agent by its own type) and its tier. Never dropped for width.
 */
export const tierHead = (a: AgentRun): string => personaName(bare(a.type), tierOfRun(a))

/** The same for a planned task: its persona when it names one, else the tier alone. */
export const plannedHead = (t: PlannedTask): string => (t.persona ? personaName(bare(t.persona), plannedTier(t)) : tr().unassigned)

/**
 * The line's meta, fullest first: model and effort, the model alone, neither. Everything
 * after the model (rung, round, verdict, error) stays in each; a narrow line takes the
 * first that fits, and the last is cut at its end when even that does not.
 */
export const metaVariants = (a: AgentRun): string[][] => {
  const all = metaOf(a)
  const rest = all.slice(1)
  return [all, ...(a.effort ? [[modelName(a.model), ...rest]] : []), rest]
}

/** The first variant `fits` accepts, else the barest. */
export const fitMeta = (variants: readonly string[][], fits: (meta: readonly string[]) => boolean): string[] => variants.find(fits) ?? variants.at(-1) ?? []

// The separator between the head and the meta, and between meta items, on the desktop.
const SEP = '  ·  '

// tier · model · effort · rung · round · verdict, as far as known.
export const metaOf = (a: AgentRun): string[] => {
  const s = tr()
  const meta = [runModel(a)]
  if (a.link?.rung) meta.push(`${s.rung} ${a.link.rung}`)
  if (a.link) meta.push(a.isRoundLocal ? `~${a.round}` : `r${a.round}`)
  else if (a.round > 1) meta.push(`${s.round} ${a.round}`)
  if (a.gate?.startsWith('validate-') && a.status !== 'running') meta.push(`${s.verdict} ${a.verdict ?? '?'}`)
  if (a.status === 'failed') meta.push(s.failed)
  return meta
}

const GREEN = '#3B9C5F'
const RED = '#D0453F'
const AMBER = '#B37316'
const ACCENT = '#8f8cf4'

/** Spend by tier, largest first: each tier's colour, word and share of the cost. */
export const spendByTier = (list: readonly AgentRun[]): { tier: string; color: string; share: number }[] => {
  const by = new Map<string, number>()
  for (const a of list) by.set(tierOfRun(a), (by.get(tierOfRun(a)) ?? 0) + a.costUsd)
  const total = [...by.values()].reduce((x, y) => x + y, 0)
  if (total <= 0) return []
  return [...by.entries()].map(([tier, cost]) => ({ tier, color: tierColor(tier), share: cost / total })).sort((x, y) => y.share - x.share)
}

/** The header's height: the title line (when there is one) and the stats, spend bar and legend. */
export const headerHeight = (title: string): number => (title ? 30 : 0) + 74

/**
 * The pane's header: the epic title (kept when it finishes, with a done mark), the three figures
 * on one line split by hairlines, then the spend split by tier as one bar in the tier colours,
 * its legend in each tier's ink, and the rates that priced it.
 */
export const headerSvg = (W: number, title: string, t: ReturnType<typeof totals>, tiers: ReturnType<typeof spendByTier> = [], rateLabel = '', isDone = false): string => {
  const s = tr()
  const top = title ? 30 : 0
  const doneW = isDone ? textWidth(s.done, 11) + 22 : 0
  const head = title
    ? `<text class="t" ${startText(W, 0, 17)} font-family="${FONT}" font-size="15" font-weight="700">${xml(fitText(title, 15, W - doneW - 8))}</text>${
        isDone ? `<rect x="${mx(W, W - doneW, doneW)}" y="4" width="${doneW}" height="18" rx="9" fill="${GREEN}" fill-opacity="0.16"/><text ${endText(W, W - 10, 17)} font-family="${FONT}" font-size="11" font-weight="700" fill="${GREEN}">${xml(s.done)}</text>` : ''
      }`
    : ''
  const third = W / 3
  const stat = (i: number, k: string, v: string) =>
    `${i ? `<line class="ln" x1="${mx(W, i * third - 0.5)}" y1="${top + 2}" x2="${mx(W, i * third - 0.5)}" y2="${top + 30}"/>` : ''}
<text class="s" ${startText(W, i * third + (i ? 12 : 0), top + 10)} font-family="${FONT}" font-size="11" font-weight="700" letter-spacing="0.6" style="font-variant-caps:all-small-caps">${xml(fitText(k, 11, third - 16))}</text>
<text class="t" ${startText(W, i * third + (i ? 12 : 0), top + 29, false)} font-family="${FONT}" font-size="17" font-weight="700" font-variant-numeric="tabular-nums">${v}</text>`
  // The spend bar: one segment a tier, in the tier's colour, 2px apart.
  const barY = top + 42
  const gap = 2
  const usable = W - gap * Math.max(0, tiers.length - 1)
  let x = 0
  const segs = tiers
    .map(tt => {
      const w = Math.max(2, usable * tt.share)
      const out = `<rect x="${mx(W, x, w).toFixed(1)}" y="${barY}" width="${w.toFixed(1)}" height="6" rx="3" fill="${tt.color}" data-tier="${xml(tt.tier)}"/>`
      x += w + gap
      return out
    })
    .join('')
  const shown = tiers.slice(0, 4)
  let lx = 0
  const legend = shown
    .map((tt, i) => {
      const label = `${tierWord(tt.tier)} ${Math.round(tt.share * 100)}%`
      const out = `<circle cx="${mx(W, lx + 3.5)}" cy="${barY + 21}" r="3.5" fill="${tt.color}"/><text class="${inkClass(tt.color)}" ${startText(W, lx + 11, barY + 25)} font-family="${FONT}" font-size="11" font-weight="600">${xml(label)}</text>`
      lx += 11 + textWidth(label, 11) + 14
      return out
    })
    .join('')
  const rates = rateLabel && W - lx > 60 ? `<text class="s" ${endText(W, W, barY + 25, true)} font-family="${FONT}" font-size="10.5">${xml(fitText(rateLabel, 10.5, W - lx - 8))}</text>` : ''
  return svg(
    W,
    headerHeight(title),
    `${head}
${stat(0, s.costEst, '≈' + fmtCost(t.cost))}${stat(1, s.tokens, fmtTokens(t.tokens))}${stat(2, s.time, fmtTime(t.time))}
${segs ? segs : `<rect class="k" x="0" y="${barY}" width="${W}" height="6" rx="3"/>`}${legend}${rates}`,
    inkCss(shown.map(tt => tt.color)),
  )
}

/**
 * A run's step text: `2/4 · note` while it runs (or after it failed); a finished run `✓ note`,
 * since a worker need not report its last step and `0/4` beside a full bar reads wrong.
 * '' when it reported no steps. `sep` goes between the count and the note.
 */
export const stepText = (a: AgentRun, sep = ' · '): string => {
  if (!a.stepTotal) return ''
  if (a.status === 'done') return `✓${a.stepNote ? ` ${a.stepNote}` : ''}`
  return `${a.stepDone ?? 0}/${a.stepTotal}${a.stepNote ? `${sep}${a.stepNote}` : ''}`
}

/** A run's headline: what it was dispatched to do; its persona when the brief named nothing. */
export const headlineOf = (a: AgentRun): string => a.description || nameOf(a)

/** A running run's stage and a finished run's ledger line, in px. */
export const RUN_H = 94
export const DONE_H = 46
export const runHeight = (a: AgentRun): number => (a.status === 'running' ? RUN_H : DONE_H)

/** The room a row keeps clear at its top trailing corner for its Details press. */
export const PRESS_W = 86

/** `ctx 14% · 139k   ≈$1.51   1:51`: a run's figures, labelled. */
const statsOf = (a: AgentRun, at: number): string => `${tr().ctx} ${ctxOf(a)}% · ${fmtTokens(a.contextTokens)}   ≈${fmtCost(a.costUsd)}   ${fmtTime(elapsed(a, at))}`

/** A validator's verdict as a chip: PASS green, FAIL red, NOTES amber, ? grey; null for any other run. */
const verdictChip = (W: number, x: number, y: number, a: AgentRun): { svg: string; w: number } | null => {
  if (!a.gate?.startsWith('validate-') || a.status === 'running') return null
  const v = a.verdict ?? '?'
  const color = v === 'PASS' ? GREEN : v === 'FAIL' ? RED : v === 'NOTES' ? AMBER : '#888780'
  const w = textWidth(v, 9.5) + 14
  return {
    svg: `<rect x="${mx(W, x, w)}" y="${y - 11}" width="${w}" height="15" rx="7.5" fill="${color}" fill-opacity="0.18"/><text x="${mx(W, x + w / 2)}" y="${y}" text-anchor="middle" font-family="${FONT}" font-size="9.5" font-weight="800" letter-spacing="0.5" fill="${color}" data-verdict="${xml(v)}">${xml(v)}</text>`,
    w,
  }
}

/**
 * A running run's stage: a tile tinted in the tier's colour, the crab large and walking, the
 * dispatch as the headline, the persona and tier leading the next line, and the steps as beads.
 */
const descOf = (text: string): string => `<desc>${xml(text)}</desc>`
const wordOf = (a: AgentRun): string => (a.status === 'running' ? tr().isRunning : a.status === 'failed' ? tr().failed : tr().isFinished)

export const stageSvg = (W: number, a: AgentRun, at: number): string => {
  const color = tierColor(tierOfRun(a))
  const scale = 1.7
  const cw = crabWidth(scale)
  const x0 = 14 + cw + 14
  const textW = W - x0 - 14
  const stats = statsOf(a, at)
  const statsW = textWidth(stats, 11) + 4
  const beads = a.stepTotal ? Math.min(a.stepTotal, 16) : 0
  const filled = a.stepTotal ? Math.round((beads * (a.stepDone ?? 0)) / a.stepTotal) : 0
  const beadsW = beads ? beads * 9 + 6 : 0
  const step = stepText(a)
  const stepRoom = Math.max(0, textW - beadsW - statsW - 12)
  return svg(
    W,
    RUN_H,
    `${descOf(rowAlt(a, at, wordOf(a)))}<rect x="0.5" y="0.5" width="${W - 1}" height="${RUN_H - 9}" rx="11" fill="${color}" fill-opacity="0.10" stroke="${color}" stroke-opacity="0.32"/>
${crab(mx(W, 14, cw), 17, avatarOfRun(a), false, true, scale, isRtl())}
<circle class="live" cx="${mx(W, x0 + 4)}" cy="${23}" r="4" fill="${color}"/>
<text class="t" ${startText(W, x0 + 14, 28)} font-family="${FONT}" font-size="15" font-weight="700">${xml(fitText(headlineOf(a), 15, textW - 14 - PRESS_W))}</text>
${tierLineSvg(W, textW, tierHead(a), metaVariants(a), color, 'class="s"', { x: x0, y: 48, size: 12 })}
${beads ? Array.from({ length: beads }, (_, i) => `<circle${i < filled ? '' : ' class="k"'} cx="${mx(W, x0 + 4 + i * 9)}" cy="67" r="3.6"${i < filled ? ` fill="${color}"` : ''}/>`).join('') : ''}
${step && stepRoom > 30 ? `<text class="t" ${startText(W, x0 + beadsW, 71)} font-family="${FONT}" font-size="12" font-weight="500" font-variant-numeric="tabular-nums">${xml(fitText(step, 12, stepRoom))}</text>` : ''}
<text class="s" ${endText(W, W - 14, 71, true)} font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${xml(stats)}</text>`,
    inkCss([color]),
  )
}

/**
 * A finished run's ledger line: a still crab, the dispatch with its cost and time, then the
 * persona and tier, the verdict as a chip, and `✓` with the last step note. No bar: the run is done.
 */
export const ledgerSvg = (W: number, a: AgentRun, at: number): string => {
  const s = tr()
  const color = tierColor(tierOfRun(a))
  const scale = 0.85
  const cw = crabWidth(scale)
  const x0 = cw + 14
  const textW = W - x0 - 6
  const figures = `≈${fmtCost(a.costUsd)} · ${fmtTime(elapsed(a, at))}`
  const figW = textWidth(figures, 11.5) + 8
  const isFailed = a.status === 'failed'
  const head = tierHead(a)
  const headW = Math.min(textWidth(head, 11), textW * 0.55)
  const chip = verdictChip(W, x0 + headW + 10, 35, a)
  const noteX = x0 + headW + 10 + (chip ? chip.w + 8 : 0)
  const note = isFailed ? `✗ ${s.failed}` : stepText(a) || '✓'
  return svg(
    W,
    DONE_H,
    `${descOf(rowAlt(a, at, wordOf(a)))}${crab(mx(W, 2, cw), 9, avatarOfRun(a), false, false, scale, isRtl())}
<text class="t" ${startText(W, x0, 18)} font-family="${FONT}" font-size="13" font-weight="600">${xml(fitText(headlineOf(a), 13, textW - figW - 36))}</text>
<text class="s" ${endText(W, W - 36, 18, true)} font-family="${FONT}" font-size="11.5" font-variant-numeric="tabular-nums">${xml(figures)}</text>
<text class="${inkClass(color)}" ${startText(W, x0, 35)} font-family="${FONT}" font-size="11" font-weight="600">${xml(fitText(head, 11, textW * 0.55))}</text>
${chip ? chip.svg : ''}
<text ${isFailed ? `fill="${RED}" font-weight="600"` : 'class="s"'} ${startText(W, noteX, 35)} font-family="${FONT}" font-size="11">${xml(fitText(note, 11, Math.max(0, W - noteX - 6)))}</text>
<line class="ln" x1="${mx(W, x0, W - x0)}" y1="${DONE_H - 0.5}" x2="${mx(W, W, 0)}" y2="${DONE_H - 0.5}"/>`,
    inkCss([color]),
  )
}

/** One run's row on the desktop: its stage while it runs, its ledger line once it ended. The fleet pane draws a child's runs with it too. */
export const agentSvg = (W: number, a: AgentRun, at: number): string => (a.status === 'running' ? stageSvg(W, a, at) : ledgerSvg(W, a, at))

/** What a screen reader hears for a row: the dispatch, persona and tier, state, step and figures. */
export const rowAlt = (a: AgentRun, at: number, word: string): string =>
  [headlineOf(a), tierHead(a), word, a.verdict ? `${tr().verdict} ${a.verdict}` : '', stepText(a), statsOf(a, at).replace(/\s+/g, ' ')].filter(Boolean).join(', ')

const STAGE_FILL: Record<StageMark, string> = { passed: GREEN, running: ACCENT, failed: RED, notes: AMBER, unknown: '', pending: '' }

/**
 * An issue's head: its key, its title, and the gate pipeline drawn as connected nodes (passed
 * green, running pulsing, failed red, advisory notes amber, pending a ring), the gate in play named.
 */
export const groupHeadSvg = (W: number, key: string, title: string, stages: readonly { short: string; mark: StageMark }[], isClosed: boolean, desc = ''): string => {
  const s = tr()
  const step = 18
  const pipeW = stages.length ? (stages.length - 1) * step + 10 : 0
  const lastDone = stages.reduce((n, st, i) => (st.mark === 'passed' || st.mark === 'notes' ? i : n), -1)
  const current = [...stages].reverse().find(st => st.mark === 'running') ?? stages.find(st => st.mark === 'failed') ?? stages.slice(lastDone + 1).find(st => st.mark === 'pending')
  const label = isClosed ? `✓ ${s.isClosed}` : current ? current.short : ''
  const labelW = label ? textWidth(label, 11) + 10 : 0
  const px0 = W - pipeW
  const keyW = textWidth(key, 13) + 8
  const nodes = stages
    .map((st, i) => {
      const cx = mx(W, px0 + 5 + i * step)
      const fill = STAGE_FILL[st.mark]
      const ring = !fill ? `<circle cx="${cx}" cy="15" r="4.2" fill="none" stroke="#9a9a96" stroke-width="1.4"${st.mark === 'unknown' ? ' stroke-dasharray="1.6 1.6"' : ''}/>` : ''
      return ring || `<circle${st.mark === 'running' ? ' class="live"' : ''} cx="${cx}" cy="15" r="4.6" fill="${fill}" data-stage="${xml(st.short)}:${st.mark}"/>`
    })
    .join('')
  return svg(
    W,
    30,
    `${desc ? descOf(desc) : ''}<text class="t" ${startText(W, 0, 20, false)} font-family="${FONT}" font-size="13" font-weight="800" letter-spacing="0.2">${xml(key)}</text>
<text class="s" ${startText(W, keyW, 20)} font-family="${FONT}" font-size="12.5">${xml(fitText(title, 12.5, Math.max(0, px0 - keyW - labelW - 12)))}</text>
${label ? `<text ${isClosed ? `fill="${GREEN}" font-weight="700"` : 'class="t" font-weight="600"'} ${endText(W, px0 - 10, 19, true)} font-family="${FONT}" font-size="11">${xml(label)}</text>` : ''}
${stages.length > 1 ? `<line class="ln" x1="${mx(W, px0 + 5)}" y1="15" x2="${mx(W, px0 + 5 + (stages.length - 1) * step)}" y2="15" stroke-width="2"/>` : ''}${nodes}`,
  )
}

/**
 * A run's open drawer on the desktop: only what its row does not already say. Its full persona
 * name heads it; labels in small caps, values beside them, on a tile tinted in the tier's colour.
 */
export const drawerSvg = (W: number, a: AgentRun, rows: readonly { key: string; label: string; value: string }[]): { svg: string; height: number } => {
  const color = tierColor(tierOfRun(a))
  const height = 34 + rows.length * 20 + 6
  const labelW = 78
  const body = rows
    .map(
      (r, i) =>
        `<text class="s" ${startText(W, 14, 46 + i * 20)} font-family="${FONT}" font-size="11" font-weight="700" letter-spacing="0.6" style="font-variant-caps:all-small-caps">${xml(r.label)}</text><text class="t" ${startText(W, 14 + labelW, 46 + i * 20)} font-family="${FONT}" font-size="12">${xml(fitText(r.value, 12, W - labelW - 28))}</text>`,
    )
    .join('')
  return {
    height,
    svg: svg(
      W,
      height,
      `<rect x="0.5" y="0.5" width="${W - 1}" height="${height - 1}" rx="10" fill="${color}" fill-opacity="0.06" stroke="${color}" stroke-opacity="0.22"/>
<text class="${inkClass(color)}" ${startText(W, 14, 22)} font-family="${FONT}" font-size="12" font-weight="700">${xml(fullNameOf(a))}</text>
${body}`,
      inkCss([color]),
    ),
  }
}

/** `marvin:validator-security · heavy`: a run's persona with its plugin prefix, and its tier. */
export const fullNameOf = (a: AgentRun): string => personaName(a.type, tierOfRun(a))

/** A planned task's meta, fullest first as `metaVariants`: size, model and effort, the blockers. */
export const plannedVariants = (t: PlannedTask): string[][] => {
  const size = t.size ? [`size ${t.size}`] : []
  const after = t.after.length ? [`${tr().after} ${t.after.join(', ')}`] : []
  const planned = t.persona ? plannedModel(t.persona, currentRegistry()) : ''
  const model = planned.split(' · ')[0] ?? ''
  const out = [[...size, ...(planned ? [planned] : []), ...after]]
  if (planned && model !== planned) out.push([...size, model, ...after])
  if (planned) out.push([...size, ...after])
  return out
}

/** A planned task's meta at its fullest. */
export const plannedMeta = (t: PlannedTask): string[] => plannedVariants(t)[0] ?? []

/**
 * A row's second line on the desktop: the head in the tier's colour, then the fullest meta
 * that fits `textW`, cut at its end when even the barest does not. `metaAttr` styles the meta.
 */
export const tierLineSvg = (
  W: number,
  textW: number,
  head: string,
  variants: readonly string[][],
  color: string,
  metaAttr: string,
  at: { x: number; y: number; size: number } = { x: 42, y: 34, size: 11 },
): string => {
  const headW = textWidth(head, at.size)
  const room = Math.max(0, textW - headW - textWidth(SEP, at.size))
  const meta = fitMeta(variants, m => textWidth(m.join(SEP), at.size) <= room).join(SEP)
  // `fill` names the tier colour; its ink class (inkCss) draws it in the pane's readable ink.
  return `<text ${startText(W, at.x, at.y)} font-family="${FONT}" font-size="${at.size}"><tspan fill="${color}" class="${inkClass(color)}" font-weight="600">${xml(head)}</tspan>${meta ? `<tspan ${metaAttr}>${SEP}${xml(fitText(meta, at.size, room))}</tspan>` : ''}</text>`
}

export const PLANNED_H = 44

/** A planned task: still and faded crab, its key and title readable, the planned persona leading the next line. */
export const plannedSvg = (W: number, t: PlannedTask): string => {
  const tier = plannedTier(t)
  const color = tierColor(tier)
  const scale = 0.85
  const cw = crabWidth(scale)
  const x0 = cw + 14
  const textW = W - x0 - 22
  const keyW = textWidth(t.key, 12) + 8
  return svg(
    W,
    PLANNED_H,
    `${crab(mx(W, 2, cw), 9, plannedAvatar(t), true, false, scale, isRtl())}
<text class="s" ${startText(W, x0, 18, false)} font-family="${FONT}" font-size="12" font-weight="700">${xml(t.key)}</text>
<text class="t" ${startText(W, x0 + keyW, 18)} font-family="${FONT}" font-size="13" font-weight="600">${xml(fitText(t.title, 13, textW - keyW))}</text>
${tierLineSvg(W, textW, plannedHead(t), plannedVariants(t), color, 'class="s"', { x: x0, y: 35, size: 11 })}
${statusMark(mx(W, W - 8), 16, 'planned', color)}
<line class="ln" x1="${mx(W, x0, W - x0)}" y1="${PLANNED_H - 0.5}" x2="${mx(W, W, 0)}" y2="${PLANNED_H - 0.5}"/>`,
    inkCss([color]),
  )
}

export const compactSvg = (W: number, list: readonly AgentRun[], planned: readonly PlannedTask[], t: ReturnType<typeof totals>): string => {
  const icons = [
    ...list.filter(a => a.status === 'running').map(a => ({ k: avatarOfRun(a), c: tierColor(tierOfRun(a)), s: 'running', dim: false })),
    ...list.filter(a => a.status !== 'running').map(a => ({ k: avatarOfRun(a), c: tierColor(tierOfRun(a)), s: a.status, dim: false })),
    ...planned.map(p => ({ k: plannedAvatar(p), c: tierColor(plannedTier(p)), s: 'planned', dim: true })),
  ]
  const fit = Math.max(1, Math.floor((W - 150) / 36))
  const shown = icons.slice(0, fit)
  const more = icons.length - shown.length
  const body = shown
    .map(
      (ic, i) =>
        rowCrab(W, i * 36, 0, ic.k, ic.dim, ic.s === 'running') +
        (ic.s === 'running' ? `<circle class="live" cx="${mx(W, i * 36 + 32)}" cy="4" r="3" fill="${ic.c}"/>` : '') +
        (ic.s === 'failed' ? `<circle cx="${mx(W, i * 36 + 31)}" cy="5" r="4.5" fill="${RED}" data-failed="1"/><path d="M${mx(W, i * 36 + 29)} 3l4 4M${mx(W, i * 36 + 33)} 3l-4 4" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/>` : ''),
    )
    .join('')
  const x = shown.length * 36 + (more ? 4 : 0)
  return svg(
    W,
    32,
    `${body}${more ? `<text class="s" ${startText(W, x, 21, false)} font-family="${FONT}" font-size="12">+${more}</text>` : ''}
<text class="s" ${endText(W, W, 21)} font-family="${FONT}" font-size="12" font-variant-numeric="tabular-nums">≈${fmtCost(t.cost)} · ${fmtTokens(t.tokens)} · ${fmtTime(t.time)}</text>`,
  )
}
