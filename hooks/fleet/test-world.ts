import type { On } from 'claude-code'
import { mock } from 'claude-code/testing'

import type { Snapshot } from '../../types'
import { QUESTIONS_SHAPE } from '../kit-literals'

// The fleet tests' world: a file system in memory (files, and symbolic links with the
// real path they land on), `mv` through `$.process`, and the session facts. The same
// FakeFs answers a plugin's `$.fs` through hooks beneath it, and a stand-in `$` for the
// reader's functions called directly (a test's own `$` carries no `fs` or `state` noun).

export const ROOT = '/repo'
export const WT = `${ROOT}/.git/worktrees`
export const NOW = Date.parse('2026-11-26T02:00:00Z')
const BRIEFING = 'Path: `.marvin/runs/<session>/<KEY|adhoc>/<UTC timestamp>-<persona>.md`'

export class FakeFs {
  files = new Map<string, string>()
  links = new Map<string, string>()
  writes: string[] = []
  moves: string[][] = []

  put(path: string, text: string): this {
    this.files.set(path, text)
    return this
  }

  private isDir(path: string): boolean {
    const pre = `${path}/`
    return [...this.files.keys(), ...this.links.keys()].some(k => k.startsWith(pre))
  }

  stat(path: string, resolve: boolean) {
    const target = this.links.get(path)
    const real = target ?? path
    const isFile = this.files.has(real)
    if (!isFile && !this.isDir(real)) throw new Error(`ENOENT: ${path}`)
    return {
      kind: isFile ? ('file' as const) : ('dir' as const),
      size: isFile ? (this.files.get(real) ?? '').length : 0,
      mtimeMs: 0,
      isLink: target !== undefined,
      ...(resolve ? { realPath: real } : {}),
    }
  }

  list(path: string) {
    const pre = `${path}/`
    const names = new Set<string>()
    for (const k of [...this.files.keys(), ...this.links.keys()]) if (k.startsWith(pre)) names.add(k.slice(pre.length).split('/')[0] ?? '')
    return [...names].map(name => {
      const p = pre + name
      const isLink = this.links.has(p)
      return { name, kind: isLink ? ('other' as const) : this.files.has(p) ? ('file' as const) : ('dir' as const), size: 0, mtimeMs: 0, isLink }
    })
  }

  read(path: string): string {
    const text = this.files.get(this.links.get(path) ?? path)
    if (text === undefined) throw new Error(`ENOENT: ${path}`)
    return text
  }

  write(path: string, text: string): void {
    this.writes.push(path)
    this.files.set(path, text)
  }

  /** The snapshot a session wrote into its git-dir, parsed. */
  status(gitDir: string): Snapshot {
    return JSON.parse(this.read(`${gitDir}/marvin-progress.json`)) as Snapshot
  }
}

/** A snapshot as a child's mod writes it, `over` changing any field. */
export const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  v: 1,
  session_id: 'child-session',
  updated: NOW,
  epic: { key: 'AOS-10', title: 'Child epic' },
  tasks: { done: 1, total: 3 },
  active: { key: 'AOS-11', gate: 'build', round: '~1' },
  crew: [{ persona: 'marvin:developer', avatar: 'engineer' }],
  agents: [],
  ctx_pct: 41,
  est_cost_usd: 1.2,
  rate_label: 'est. (built-in rates)',
  state: 'working',
  ...over,
})

/** A child worktree's admin folder: its marker (`mode=sub` for a sub-session), and its status file unless null. */
export function child(fs: FakeFs, name: string, epic: string, s: Snapshot | null | string, mode?: 'sub'): void {
  fs.put(`${WT}/${name}/marvin-fleet`, `role=child\nepic=${epic}\n${mode ? `mode=${mode}\n` : ''}`)
  if (s !== null) fs.put(`${WT}/${name}/marvin-progress.json`, typeof s === 'string' ? s : JSON.stringify(s))
}

/**
 * marvin's `questions.list` as `$.state.get` returns it: the atom is shaped (marvin's
 * hooks/questions/pane.tsx), so the stored value is `{ shape, value }`, exactly as the engine
 * keeps it. `shape` overrides the tag (a bumped marvin); undefined is nothing published.
 */
export const questionsRead = (questions: unknown, shape: string = QUESTIONS_SHAPE) =>
  questions === undefined ? { version: 0 } : { value: { shape, value: questions }, version: 1 }

/** The gate's snapshot (marvin-resource-gate.sh's `marvin-resource.json`), `over` changing any field. */
export const ramSnap = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  v: 1,
  updated: NOW,
  floor_pct: 15,
  run_max_pct: 10,
  host: { total_mb: 16384, free_mb: 6553, free_pct: 40 },
  vm: { total_mb: 8192, free_mb: 4096, free_pct: 50 },
  queue: { holder: { project: 'repo', worktree: 'AOS-1-parser', cmd: 'npm test', since: 42 }, waiters: 1 },
  slots: 1,
  stacks: [{ project: 'repo', owner: 'AOS-2-cli', since: 300 }],
  // AOS-10's worktree first: a bare prefix match would give it to AOS-1. Another project on this
  // machine (`kit`, the same tracker prefix) has worktrees for AOS-1 and AOS-3: never this repo's.
  worktrees: [
    { project: 'kit', owner: 'AOS-1-parser', mb: 5000, pct: 30, over: true },
    { project: 'kit', owner: 'AOS-3-docs', mb: 700, pct: 4, over: false },
    { project: 'repo', owner: 'AOS-10-other', mb: 999, pct: 6, over: false },
    { project: 'repo', owner: 'AOS-1-parser', mb: 812, pct: 4, over: false },
    { project: 'repo', owner: 'AOS-2-cli', mb: 2400, pct: 14, over: true },
    { project: 'repo', owner: 'main', mb: 300, pct: 1, over: false },
  ],
  ...over,
})

/** The gate's snapshot in the main checkout's git-dir. */
export const RESOURCE = `${ROOT}/.git/marvin-resource.json`

export type Opts = { role?: 'master' | 'child' | null; mode?: 'sub'; questions?: unknown; mvFails?: boolean; opened?: string[]; titles?: string[]; cwd?: string; lang?: string }

/** A Marvin session in the main checkout at /repo, its own marker as `role` says. */
export function world(on: On, fs: FakeFs, opts: Opts = {}) {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  mock.env(on, { HOME: '/nowhere', LANG: opts.lang ?? 'en_US.UTF-8' })
  fs.put(`${ROOT}/.marvin/agents/briefing.md`, BRIEFING)
  fs.put(`${ROOT}/.git/HEAD`, 'ref: refs/heads/develop\n')
  const mode = opts.mode ? `mode=${opts.mode}\n` : ''
  if (opts.role === 'master') fs.put(`${ROOT}/.git/marvin-fleet`, `role=master\n${mode}`)
  if (opts.role === 'child') fs.put(`${ROOT}/.git/marvin-fleet`, `role=child\nepic=AOS-99\n${mode}`)
  on('settings.read', async () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: opts.cwd ?? ROOT }) as never)
  on('session.id', () => ({ value: 'sess-1' }) as never)
  on('session.repo', () => ({ value: { root: ROOT, remote: null, internal: false } }) as never)
  on('tool.register', () => ({ value: {} }) as never)
  on('command.register', () => ({ value: {} }) as never)
  on('ui.open', (_$, e) => {
    opts.opened?.push(e.id)
    opts.titles?.push(e.title ?? '')
    return { value: { isPlaced: true } }
  })
  on('ui.render', () => ({ type: 'engine', ref: 0 }) as never)
  // marvin's questions state only; the mod's own atoms are the engine's.
  on('state.get', ((_$: unknown, e: { plugin: string; key: string }, next: (e: unknown) => unknown) =>
    e.plugin === 'marvin' && e.key === 'questions.list' ? { value: questionsRead(opts.questions) } : next(e)) as never)
  on('fs.read', ((_$: unknown, e: { path: string }) => ({ value: fs.read(e.path) })) as never)
  on('fs.write', ((_$: unknown, e: { path: string; text: string }) => {
    fs.write(e.path, e.text)
    return { value: undefined }
  }) as never)
  on('fs.stat', ((_$: unknown, e: { path: string; resolve: boolean }) => ({ value: fs.stat(e.path, e.resolve) })) as never)
  on('fs.list', ((_$: unknown, e: { path: string }) => ({ value: fs.list(e.path) })) as never)
  on('process.run', ((_$: unknown, e: { argv: readonly string[] }) => {
    const [cmd, flag, from, to] = e.argv
    if (cmd === 'mv' && flag === '-f' && from && to && !opts.mvFails) {
      fs.moves.push([from, to])
      fs.files.set(to, fs.read(from))
      fs.files.delete(from)
      return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    return { value: { exitCode: 14, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  }) as never)
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: `a${++n}` }))
  on('turn.complete', ((_$: unknown, e: { answer: string }) => ({ text: e.answer })) as never)
  return clock
}

/** A stand-in `$` for the fleet's functions called directly: `fs`, `process` (mv), `clock` and `state` over the world. */
export const standIn = (fs: FakeFs, now: number | (() => number) = NOW, questions?: unknown) =>
  ({
    fs: {
      stat: async (p: string, o?: { resolve: boolean }) => fs.stat(p, !!o?.resolve),
      list: async (p: string) => fs.list(p),
      read: async (p: string) => fs.read(p),
      write: async (p: string, t: string) => fs.write(p, t),
    },
    process: {
      run: async (argv: readonly string[]) => {
        const [cmd, , from, to] = argv
        if (cmd !== 'mv' || !from || !to) return { exitCode: 14, stdout: '', stderr: '' }
        fs.moves.push([from, to])
        fs.files.set(to, fs.read(from))
        fs.files.delete(from)
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    },
    clock: { now: async () => (typeof now === 'function' ? now() : now), after: (_ms: number, fn: () => void) => (fn(), { cancel: () => undefined }) },
    state: { get: async () => questionsRead(questions) },
  }) as never
