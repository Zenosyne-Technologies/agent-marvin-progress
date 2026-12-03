import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'
import type { MarvinPersonas } from 'marvin'

import type { AgentRun, Fleet, MainLoop, Panel, Pricing } from '../types'
import { isMarvinSession } from './flow'
import { BUILTIN_LABEL } from './pricing'
import { readRegistry, tierOf } from './registry'

// The mod's state, its words, and the module-scope facts session.start sets again on every
// (re)load: the language and marvin's published persona registry.

// The scan lists the values each module reads and writes, so every module declares the
// atoms it uses itself; the defaults live here, once.
export const PANEL_DEFAULT: Panel = { isCompact: false, isDoneCollapsed: false, autoOpenedFor: '' }
export const PRICING_DEFAULT: Pricing = { rates: [], label: BUILTIN_LABEL, isLoaded: false, isRetried: false }
export const FLEET_DEFAULT: Fleet = { isMaster: false, rows: [], dropped: [], expanded: null, mode: 'fleet', ram: null, unitKeys: [] }
export const MAIN_DEFAULT: MainLoop = { ctxPct: 0, isBusy: false, blocked: null, blockedBy: null }

const now = atom({ plugin: 'marvin-progress', key: 'now' } as const, 0)
const panel = atom({ plugin: 'marvin-progress', key: 'panel' } as const, PANEL_DEFAULT)
const session = atom({ plugin: 'marvin-progress', key: 'session' } as const, { isMarvin: null })

export const PANE = 'marvin-agents'

// ---------------------------------------------------------------------------
// Language: the `language` option, else Claude Code's `language` setting, else the
// process locale; English when nothing says Hebrew or Russian.

export type Lang = 'en' | 'ru' | 'he'

/** The sub-session pane's title word in English: marvin's `SUB_PANE_TITLE` (kit-contract.test.ts holds them equal). */
export const SUB_TITLE_EN = 'Sub-sessions'

const STRINGS = {
  en: {
    pane: 'Agents', cost: 'Cost', costEst: 'Cost (est.)', tokens: 'Tokens', time: 'Time', collapse: 'Collapse', expand: 'Expand',
    running: 'Running', finished: 'Done', planned: 'Planned', empty: 'No subagents yet.', round: 'round',
    failed: 'error', after: 'after', tokensWord: 'tokens', agentsCount: 'agents', isRunning: 'running',
    isFinished: 'finished', isPlanned: 'planned', opened: 'Agents panel opened.', closed: 'Agents panel closed.',
    done: 'Done', ctx: 'ctx', unlinked: 'unlinked', unassigned: 'unassigned', isClosed: 'closed', rung: 'rung', verdict: 'verdict',
    dispatching: 'dispatching', marvin: 'Marvin',
    fleet: {
      pane: 'Fleet', thisSession: 'This session', epics: 'epics', blocked: 'blocked', waiting: 'waiting for you', working: 'working',
      idle: 'idle', stale: 'stale', noData: 'no data', skipped: 'Skipped', empty: 'No child epics yet.', more: 'more', agents: 'agents',
      opened: 'Fleet pane opened.', closed: 'Fleet pane closed.', notMaster: 'This session is not a fleet master: there is no fleet view.',
      questions: 'Open /marvin-questions for the questions.',
      sub: SUB_TITLE_EN, units: 'units', unit: 'sub-session', ram: 'RAM', over: 'over budget',
    },
    detail: {
      details: 'Details', hide: 'Hide', task: 'Task', dispatch: 'Dispatch', gate: 'Gate', persona: 'Persona', model: 'Model',
      steps: 'Steps', time: 'Time', spend: 'Spend', report: 'Report', started: 'started', running: 'running', took: 'took',
      noSteps: 'not reported', support: 'support',
    },
    tasks: {
      show: 'Show', hide: 'Hide', progress: 'Progress', lastEpic: 'Last epic', upNext: 'Up next', tasksWord: 'tasks', more: 'more',
      nothingRunning: 'Nothing running', done: 'done', running: 'running', waiting: 'waiting', failed: 'failed', after: 'after',
      finished: 'Epic done', opened: 'Band details shown.', closed: 'Band details hidden.',
      idle: 'idle', last: 'last', idleHint: 'Nothing in progress. The next plan shows here.',
    },
    widget: { active: 'Marvin is active', agents: 'Agents' },
    tier: { orchestrator: 'orchestrator', heavy: 'heavy', small: 'small', micro: 'micro', ladder: 'ladder', frontier: 'frontier', other: 'other' },
    effort: { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
  },
  ru: {
    pane: 'Агенты', cost: 'Стоимость', costEst: 'Стоимость (оценка)', tokens: 'Токены', time: 'Время', collapse: 'Свернуть', expand: 'Развернуть',
    running: 'Работают', finished: 'Готово', planned: 'Запланированы', empty: 'Субагентов пока нет.', round: 'раунд',
    failed: 'ошибка', after: 'после', tokensWord: 'токенов', agentsCount: 'агентов', isRunning: 'работает',
    isFinished: 'завершён', isPlanned: 'запланирована', opened: 'Панель агентов открыта.', closed: 'Панель агентов закрыта.',
    done: 'Готово', ctx: 'ctx', unlinked: 'без пути', unassigned: 'не назначена', isClosed: 'закрыта', rung: 'ступень', verdict: 'вердикт',
    dispatching: 'запуск', marvin: 'Marvin',
    fleet: {
      pane: 'Флот', thisSession: 'Эта сессия', epics: 'эпиков', blocked: 'ждут', waiting: 'ждёт вас', working: 'работает',
      idle: 'простаивает', stale: 'устарело', noData: 'нет данных', skipped: 'Пропущено', empty: 'Дочерних эпиков пока нет.', more: 'ещё', agents: 'агенты',
      opened: 'Панель флота открыта.', closed: 'Панель флота закрыта.', notMaster: 'Эта сессия не мастер флота: панели флота нет.',
      questions: 'Вопросы: /marvin-questions.',
      sub: 'Подсессии', units: 'юниты', unit: 'подсессия', ram: 'ОЗУ', over: 'сверх бюджета',
    },
    detail: {
      details: 'Подробнее', hide: 'Скрыть', task: 'Задача', dispatch: 'Запуск', gate: 'Гейт', persona: 'Персона', model: 'Модель',
      steps: 'Шаги', time: 'Время', spend: 'Расход', report: 'Отчёт', started: 'начат', running: 'идёт', took: 'длился',
      noSteps: 'не сообщались', support: 'поддержка',
    },
    tasks: {
      show: 'Показать', hide: 'Скрыть', progress: 'Прогресс', lastEpic: 'Последний эпик', upNext: 'Далее', tasksWord: 'задач', more: 'ещё',
      nothingRunning: 'Сейчас ничего не идёт', done: 'готово', running: 'в работе', waiting: 'ждут', failed: 'сбой', after: 'после',
      finished: 'Эпик готов', opened: 'Подробности показаны.', closed: 'Подробности скрыты.',
      idle: 'ожидание', last: 'последний', idleHint: 'Сейчас ничего не идёт. Следующий план появится здесь.',
    },
    widget: { active: 'Marvin активен', agents: 'Агенты' },
    tier: { orchestrator: 'оркестратор', heavy: 'тяжёлый', small: 'малый', micro: 'микро', ladder: 'лестница', frontier: 'фронтир', other: 'другой' },
    effort: { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
  },
  he: {
    pane: 'סוכנים', cost: 'עלות', costEst: 'עלות (הערכה)', tokens: 'טוקנים', time: 'זמן', collapse: 'כיווץ', expand: 'הרחבה',
    running: 'פועלים', finished: 'הסתיימו', planned: 'מתוכננים', empty: 'עדיין אין סוכנים.', round: 'סבב',
    failed: 'שגיאה', after: 'אחרי', tokensWord: 'טוקנים', agentsCount: 'סוכנים', isRunning: 'פועל',
    isFinished: 'הסתיים', isPlanned: 'מתוכנן', opened: 'חלונית הסוכנים נפתחה.', closed: 'חלונית הסוכנים נסגרה.',
    done: 'הושלם', ctx: 'הקשר', unlinked: 'ללא נתיב', unassigned: 'לא שובצה', isClosed: 'נסגרה', rung: 'שלב', verdict: 'פסיקה',
    dispatching: 'משגר', marvin: 'Marvin',
    fleet: {
      pane: 'צי', thisSession: 'הסשן הזה', epics: 'אפיקים', blocked: 'חסומים', waiting: 'ממתין לך', working: 'עובד',
      idle: 'פנוי', stale: 'לא עדכני', noData: 'אין נתונים', skipped: 'דולגו', empty: 'עדיין אין אפיקים בצי.', more: 'עוד', agents: 'סוכנים',
      opened: 'חלונית הצי נפתחה.', closed: 'חלונית הצי נסגרה.', notMaster: 'הסשן הזה אינו מאסטר של צי: אין תצוגת צי.',
      questions: 'השאלות: ‎/marvin-questions.',
      sub: 'תת-סשנים', units: 'יחידות', unit: 'תת-סשן', ram: 'זיכרון', over: 'מעל התקציב',
    },
    detail: {
      details: 'פרטים', hide: 'הסתרה', task: 'משימה', dispatch: 'שיגור', gate: 'שער', persona: 'פרסונה', model: 'מודל',
      steps: 'צעדים', time: 'זמן', spend: 'הוצאה', report: 'דוח', started: 'התחיל', running: 'רץ', took: 'ארך',
      noSteps: 'לא דווחו', support: 'תמיכה',
    },
    tasks: {
      show: 'הצגה', hide: 'הסתרה', progress: 'התקדמות', lastEpic: 'האפיק האחרון', upNext: 'הבא בתור', tasksWord: 'משימות', more: 'עוד',
      nothingRunning: 'אין עבודה פעילה', done: 'הושלמו', running: 'בעבודה', waiting: 'ממתינות', failed: 'נכשלה', after: 'אחרי',
      finished: 'האפיק הושלם', opened: 'הפרטים מוצגים.', closed: 'הפרטים הוסתרו.',
      idle: 'במנוחה', last: 'אחרון', idleHint: 'אין עבודה פעילה. התוכנית הבאה תופיע כאן.',
    },
    widget: { active: 'Marvin פעיל', agents: 'סוכנים' },
    tier: { orchestrator: 'מתזמר', heavy: 'כבד', small: 'קטן', micro: 'זעיר', ladder: 'סולם', frontier: 'חזית', other: 'אחר' },
    effort: { low: 'נמוך', medium: 'בינוני', high: 'גבוה', xhigh: 'גבוה מאוד', max: 'מקסימלי' },
  },
} as const

// Module scope is fine here: session.start sets it again on every (re)load.
let lang: Lang = 'en'
export const setLang = (l: Lang): void => {
  lang = l
}
export const tr = () => STRINGS[lang]

/**
 * The fleet pane's title: `Sub-sessions · <milestone>` under `mode=sub` (the milestone from
 * this session's own flow; the word alone without one), `Fleet` otherwise.
 */
export const fleetTitle = (f: Pick<Fleet, 'mode'>, milestone: string): string =>
  f.mode === 'sub' ? [tr().fleet.sub, milestone].filter(Boolean).join(' · ') : tr().fleet.pane

// Hebrew draws every row mirrored: crab and title on the right, numbers on the left.
export const isRtl = (): boolean => lang === 'he'

// Tier and effort words as shown; anything unknown shows as it came.
export const tierWord = (tier: string): string => (tr().tier as Record<string, string>)[tier] ?? tier
export const effortWord = (effort: string): string => (tr().effort as Record<string, string>)[effort] ?? effort

const isRussian = (v: unknown): boolean => typeof v === 'string' && /^(ru|russian|рус)/i.test(v.trim())
const isHebrew = (v: unknown): boolean => typeof v === 'string' && /^(he|iw|hebrew|עברית)/i.test(v.trim())
const langOf = (v: unknown): Lang => (isHebrew(v) ? 'he' : isRussian(v) ? 'ru' : 'en')

export async function detectLang($: EngineInterface, option: unknown): Promise<Lang> {
  if (option === 'en' || option === 'ru' || option === 'he') return option
  try {
    const settings = (await $.settings.read()) as Record<string, unknown>
    if (typeof settings.language === 'string' && settings.language.trim()) return langOf(settings.language)
  } catch {
    // No settings: fall through to the locale.
  }
  const locale = (await $.env.get('LC_ALL')) || (await $.env.get('LC_MESSAGES')) || (await $.env.get('LANG'))
  return langOf(locale)
}

// ---------------------------------------------------------------------------
// marvin's published persona registry, read again whenever a run starts or the flow is
// reported: marvin's module publishes below this one in the hook chain, after our
// session.start. Module scope, like `lang`: refreshed on every (re)load.

let registry: MarvinPersonas | null = null
export const currentRegistry = (): MarvinPersonas | null => registry
export async function refreshRegistry($: EngineInterface): Promise<MarvinPersonas | null> {
  registry = await readRegistry($)
  return registry
}

export const tierOfRun = (a: AgentRun): string => tierOf(a.type, a.model, registry)

/** Whether this is a Marvin session, checked once and kept for the session. */
export async function marvinSession($: EngineInterface): Promise<boolean> {
  const known = (await read($, session)).isMarvin
  if (known !== null) return known
  const isMarvin = await isMarvinSession($)
  await update($, session, () => ({ isMarvin }))
  return isMarvin
}

// ---------------------------------------------------------------------------
// The agents pane: opened by a press, a command or a run starting.

/** Opens the agents pane (or brings it forward), its clock set to now. */
export async function openPane($: EngineInterface): Promise<void> {
  const at = await $.clock.now()
  await update($, now, () => at)
  await $.ui.open({ id: PANE, title: tr().pane })
}

/** Opens the agents pane, or closes it when it is up; true when it ends up open. */
export async function togglePane($: EngineInterface): Promise<boolean> {
  const isOpen = (await $.ui.panes()).some(p => p.id === PANE)
  if (isOpen) {
    await $.ui.close({ id: PANE })
    return false
  }
  await openPane($)
  return true
}

/** Opens the pane by itself once per `key` (a flow, or any agent at all). */
export async function autoOpen($: EngineInterface, key: string): Promise<void> {
  const p = await read($, panel)
  if (p.autoOpenedFor === key) return
  await update($, panel, prev => ({ ...prev, autoOpenedFor: key }))
  // Not awaited: opening must not hold a spawn or a report; a refusal is not an error here.
  void $.ui.open({ id: PANE, title: tr().pane }).then(undefined, () => undefined)
}
