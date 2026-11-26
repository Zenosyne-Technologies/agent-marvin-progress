import type { MarvinPersonas, MarvinSprite, Tier } from 'marvin'

import { COSTUME_ART } from './costumes'

// Each `marvin:*` persona declares its own crab in its frontmatter; marvin's module
// publishes the declarations in `marvin.personas` (progress-panel.md, "Avatars"). This
// resolves one run's avatar, field by field: the declared value, else the persona's tier
// default, else the generic crab. An unknown slug, a bad colour or a rejected sprite falls
// through for that field alone. Nothing a persona file wrote reaches the drawing unchecked:
// slugs come from closed lists, colours pass the hex check, a sprite is re-checked here.

export type Avatar = { costume: string; color: string; motion: string; sprite?: MarvinSprite }

// The mod's copy of the closed vocabularies (`COSTUMES` and `MOTIONS` in marvin's
// hooks/progress/contract.ts), used when marvin publishes none; a published list is
// intersected with these, so a slug the mod has no art or CSS for always falls back.
export const MOD_COSTUMES: readonly string[] = ['engineer', 'builder', 'racer', 'detective', 'inspector', 'guard', 'painter', 'scribe', 'ponytail', 'courier', 'climber', 'astronaut', 'conductor', 'generic']
export const MOD_MOTIONS: readonly string[] = ['walk', 'turn', 'tap', 'run', 'sweep', 'tick', 'bob', 'scribble', 'swish', 'climb', 'float']

// Plain clay body, grey accent, walking only.
export const GENERIC: Avatar = { costume: 'generic', color: '#888780', motion: 'walk' }
// The built-in Explore agent keeps upstream's pirate.
export const EXPLORE: Avatar = { costume: 'explore', color: GENERIC.color, motion: 'turn' }

// One costume, colour and motion per tier; each colour holds 3:1 or better against the
// pane's light (#f4f3f0) and dark (#262625) backgrounds.
export const TIER_DEFAULTS: Readonly<Record<Tier, Avatar>> = {
  orchestrator: { costume: 'conductor', color: '#7F77DD', motion: 'sweep' },
  heavy: { costume: 'engineer', color: '#D85A30', motion: 'turn' },
  small: { costume: 'builder', color: '#378ADD', motion: 'tap' },
  micro: { costume: 'racer', color: '#1A9A70', motion: 'run' },
  ladder: { costume: 'climber', color: '#B37316', motion: 'climb' },
  frontier: { costume: 'astronaut', color: '#6E6AE8', motion: 'float' },
  other: GENERIC,
}

/** The tier's own colour (labels, bars, status marks); the generic grey for anything unknown. */
export const tierColor = (tier: string): string => (TIER_DEFAULTS as Record<string, Avatar>)[tier]?.color ?? GENERIC.color

export const HEX = /^#[0-9A-Fa-f]{6}$/
export const SPRITE_MAX_W = 30
export const SPRITE_MAX_H = 28
const PALETTE_MAX = 32

// The published sprite's shape, checked again: 1-28 rows of 1-30 cells, one character a
// cell, palette keys single characters with `#RRGGBB` values only. A copy, or null.
export function checkSprite(s: unknown): MarvinSprite | null {
  if (!s || typeof s !== 'object') return null
  const { rows, palette } = s as { rows?: unknown; palette?: unknown }
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > SPRITE_MAX_H) return null
  if (!rows.every(r => typeof r === 'string' && [...r].length > 0 && [...r].length <= SPRITE_MAX_W)) return null
  if (!palette || typeof palette !== 'object' || Array.isArray(palette)) return null
  const entries = Object.entries(palette as Record<string, unknown>)
  if (entries.length === 0 || entries.length > PALETTE_MAX) return null
  if (!entries.every(([k, v]) => [...k].length === 1 && k !== ' ' && typeof v === 'string' && HEX.test(v))) return null
  return { rows: [...(rows as string[])], palette: Object.fromEntries(entries) as Record<string, string> }
}

// A published list narrows the mod's own; an absent or empty one leaves it whole.
const vocab = (mine: readonly string[], published: unknown): readonly string[] =>
  Array.isArray(published) && published.length > 0 ? mine.filter(s => published.includes(s)) : mine

const slug = (v: unknown, allowed: readonly string[]): string | undefined => (typeof v === 'string' && allowed.includes(v) ? v : undefined)

/**
 * One run's avatar. `persona` is the subagent type: empty for the main session (the
 * orchestrator's conductor); a `marvin:*` name resolves from its declaration; `Explore`
 * keeps upstream's costume; any other subagent is the generic crab.
 */
export function resolveAvatar(persona: string, tier: Tier | string, reg: MarvinPersonas | null): Avatar {
  if (!persona) return TIER_DEFAULTS.orchestrator
  if (persona === 'Explore') return EXPLORE
  if (!persona.startsWith('marvin:')) return GENERIC
  const base = (TIER_DEFAULTS as Record<string, Avatar>)[tier] ?? GENERIC
  const declared = reg?.personas.find(p => p.name === persona)
  const costumes = vocab(MOD_COSTUMES, reg?.costumes).filter(c => Object.hasOwn(COSTUME_ART, c))
  const motions = vocab(MOD_MOTIONS, reg?.motions)
  const color = typeof declared?.avatar_color === 'string' && HEX.test(declared.avatar_color) ? declared.avatar_color : base.color
  const sprite = declared?.sprite === undefined ? null : checkSprite(declared.sprite)
  return {
    costume: slug(declared?.avatar, costumes) ?? base.costume,
    color,
    motion: slug(declared?.avatar_motion, motions) ?? base.motion,
    ...(sprite ? { sprite } : {}),
  }
}
