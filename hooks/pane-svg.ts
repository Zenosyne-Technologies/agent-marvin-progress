import type { AgentRun, PlannedTask } from '../types'
import { FONT, ctxOf, elapsed, endText, fitText, fmtCost, fmtTime, fmtTokens, headerHeight, modelName, mx, progressOf, rowCrab, runModel, startText, statusMark, svg, textWidth, xml } from './draw'
import { GENERIC, resolveAvatar, tierColor } from './avatar'
import type { Avatar } from './avatar'
import { plannedModel, tierOf } from './registry'
import { currentRegistry, tierOfRun, tierWord, tr } from './state'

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
export const plannedHead = (t: PlannedTask): string => (t.persona ? personaName(bare(t.persona), plannedTier(t)) : tierWord(plannedTier(t)))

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

export const headerSvg = (W: number, title: string, t: ReturnType<typeof totals>): string => {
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
${tile(0, fitText(s.costEst, 11, tw - 18), '≈' + fmtCost(t.cost))}${tile(1, s.tokens, fmtTokens(t.tokens))}${tile(2, s.time, fmtTime(t.time))}`,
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

/** One run's row on the desktop; the fleet pane draws a child's runs with it too. */
export const agentSvg = (W: number, a: AgentRun, at: number): string => {
  const s = tr()
  const color = tierColor(tierOfRun(a))
  const ctx = ctxOf(a)
  const textW = W - 42 - 22
  const progress = progressOf(a)
  const stats = `${s.ctx} ${ctx}% · ${fmtTokens(a.contextTokens)}  ≈${fmtCost(a.costUsd)}  ${fmtTime(elapsed(a, at))}`
  const steps = stepText(a)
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
${tierLineSvg(W, textW, tierHead(a), metaVariants(a), color, 'class="s"')}
${steps && stepsW > 30 ? `<text class="t" ${startText(W, 42, 49)} font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${xml(fitText(steps, 11, stepsW))}</text>` : ''}
<text class="s" ${endText(W, 42 + textW, 49, true)} font-family="${FONT}" font-size="11" font-variant-numeric="tabular-nums">${stats}</text>
<rect class="k" x="${mx(W, 42, textW)}" y="55" width="${textW}" height="4" rx="2"/><rect${progress === null ? ' class="m"' : ''} x="${mx(W, 42, fillW)}" y="55" width="${fillW}" height="4" rx="2"${progress === null ? '' : ` fill="${color}"`}/>
${statusMark(mx(W, W - 8), 16, a.status, color)}
<line class="ln" x1="0" y1="65.5" x2="${W}" y2="65.5"/>`,
  )
}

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
export const tierLineSvg = (W: number, textW: number, head: string, variants: readonly string[][], color: string, metaAttr: string): string => {
  const headW = textWidth(head, 11)
  const room = Math.max(0, textW - headW - textWidth(SEP, 11))
  const meta = fitMeta(variants, m => textWidth(m.join(SEP), 11) <= room).join(SEP)
  return `<text ${startText(W, 42, 34)} font-family="${FONT}" font-size="11"><tspan fill="${color}">${xml(head)}</tspan>${meta ? `<tspan ${metaAttr}>${SEP}${xml(fitText(meta, 11, room))}</tspan>` : ''}</text>`
}

export const plannedSvg = (W: number, t: PlannedTask): string => {
  const tier = plannedTier(t)
  const color = tierColor(tier)
  const textW = W - 42 - 22
  return svg(
    W,
    46,
    `${rowCrab(W, 0, 6, plannedAvatar(t), true)}
<text class="s" ${startText(W, 42, 18)} font-family="${FONT}" font-size="13" font-weight="600">${xml(fitText(`${t.key} · ${t.title}`, 13, textW))}</text>
${tierLineSvg(W, textW, plannedHead(t), plannedVariants(t), color, 'class="m"')}
${statusMark(mx(W, W - 8), 16, 'planned', color)}
<line class="ln" x1="0" y1="45.5" x2="${W}" y2="45.5"/>`,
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
