import type { EngineInterface } from 'claude-code'
import type { MarvinPersona, MarvinPersonas, Tier } from 'marvin'

// Tiers and planned models come from marvin's published `marvin.personas`; when it is
// absent or does not name a persona, the run's model id decides (see `tierOf`).

export const TIERS: readonly Tier[] = ['orchestrator', 'heavy', 'small', 'micro', 'ladder', 'frontier', 'other']

const isPersona = (p: unknown): p is MarvinPersona =>
  typeof p === 'object' && p !== null && typeof (p as MarvinPersona).name === 'string' && typeof (p as MarvinPersona).model === 'string'

// Minimal shape check; `null` for anything marvin's module has not published or published malformed.
export async function readRegistry($: EngineInterface): Promise<MarvinPersonas | null> {
  try {
    const got = await $.state.get({ plugin: 'marvin', key: 'personas' } as const)
    const v = got?.value as MarvinPersonas | null | undefined
    if (!got || got.version === 0 || !v || typeof v !== 'object' || !Array.isArray(v.personas)) return null
    // `effort` is drawn after the model: anything but a string is none.
    return { ...v, personas: v.personas.filter(isPersona).map(p => (typeof p.effort === 'string' ? p : { ...p, effort: '' })) }
  } catch {
    return null
  }
}

const personaOf = (name: string, reg: MarvinPersonas | null): MarvinPersona | undefined => reg?.personas.find(p => p.name === name)

// The registry's tier for a named persona; else the model-id prefix; else `other`.
// An empty subagent type is the main session: the orchestrator.
export function tierOf(subagentType: string, model: string, reg: MarvinPersonas | null): Tier {
  const named = personaOf(subagentType, reg)
  if (named && TIERS.includes(named.tier)) return named.tier
  if (!subagentType) return 'orchestrator'
  const id = model.toLowerCase()
  if (id.startsWith('claude-opus-')) return 'heavy'
  if (id.startsWith('claude-sonnet-')) return 'small'
  if (id.startsWith('claude-haiku-')) return 'micro'
  if (id.startsWith('claude-fable-')) return 'ladder'
  return 'other'
}

// "Opus 5.5 · medium" as the registry plans it for a persona, an empty part left out; '' when it names none.
export function plannedModel(persona: string, reg: MarvinPersonas | null): string {
  const p = personaOf(persona, reg)
  return p ? [p.model, p.effort].filter(s => typeof s === 'string' && s.trim() !== '').join(' · ') : ''
}
