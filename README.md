# marvin-progress

A Claude Code mod: a live progress band above the prompt and a panel of subagents, for [Marvin](https://github.com/Zenosyne-Technologies/agent-operating-kit) (the Agentic Operating System). An optional companion of the `marvin` plugin: it declares `dependencies: ["marvin"]`, so without `marvin` installed it does not load at all (Claude Code reports the dependency unsatisfied). The kit's side of the seam is `.marvin/agents/progress-panel.md`.

- **Progress band**: one row above the prompt, `Milestone · Epic  ▕██████░░░░▏ 3/7 · AOS-312 › validate-security r2  ×4`. The `×N` button counts the crew (runs plus planned tasks) and opens the agents panel; `✕` hides the band until the next report or dispatch. Before any `progress` call it shows only the active key and gate. It shares the line with marvin's open-questions segment (`❓ N`): this mod draws its segment first and whatever sits beneath it in the hook chain after it, Claude Code's own placeholder dropped. The questions segment is never cut: when the line is narrow this segment drops the epic title, then the milestone, then the bar's label.
- **Agents panel** (`/marvin-agents` toggles it; `/marvin-agents open` opens it or brings it forward without toggling): sections *Running*, *Planned* and *Done* (collapsible). Runs group under their issue key with a gate strip, `build ✓ › completion ✓ › security ● › document ○` (`visual`, advisory, appears when a visual validator ran). A row shows the persona, its tier colour and its crab (see *Avatars*), model and effort, rung and round, the worker's step bar (or its context fill in grey), tokens, estimated cost and time; the header keeps the totals. `prefers-reduced-motion` stops the animations.
- **Fleet view** (`/marvin-fleet` toggles it, `/marvin-fleet open` opens it; a fleet master only): one row per child epic across the worktrees. See *Fleet view* below.

Slash commands cannot be namespaced by a mod, hence the `marvin-` prefix.

## The flow model

The orchestrator reports the plan; the runs show where each task stands.

- **`mcp__marvin-progress__progress`** takes `{ milestone?, epic?, tasks?, closed?, finished? }`, each task `{ key, title, size?, persona?, after }` (`persona` a `marvin:*` name, `after` the keys it waits for). Fields left out keep their value; `closed` adds keys, each counted once; a new milestone or epic starts a new flow. The orchestrator calls it at milestone or epic start, on a re-plan, at task close and at epic end, never per gate. Only the main session can: a call from a subagent is ignored.
- **Gates from the runs.** When a `marvin:*` agent spawns, the mod reads its brief for the agent's own run path, the repo-relative `.marvin/runs/<session>/<KEY|adhoc>/<UTC ts>-<persona>[-<rung>][-a<n>][-<slice>].md` whose persona is the agent's own (absolute paths, such as a ledger or a prior report to read, are skipped). The filename is split with marvin's published persona and rung lists (`marvin.personas`), or the mod's copy of the kit contract when marvin published none. The persona gives the gate: builders and the escalation ladder `build`, the validators `validate-completion`, `validate-security` and `validate-visual`, the documenter `document`; ponytail, researcher and codex are support runs under the key.
- **Verdicts.** A validator's final message carries one `VERDICT:` line, read as the kit's own gate reads it: outside code fences, exactly one, and only its own values, `PASS|FAIL` from the completion and security validators, `PASS|NOTES` from the visual one. FAIL from completion or security bounces the task to build; visual NOTES draws as advisory and the visual validator never blocks. Any other value, a missing or malformed line, or a validator run that ended in an error draws `verdict ?` (the row shows the error) and changes no task state.
- **Rounds.** `r3` is the path's own `a3` (the ledger's numbering); without one, `~2` counts this session's build dispatches for the key.
- A `marvin:*` brief with no parseable run path shows as **unlinked** under its tier and changes no task.

**Marvin sessions.** A session is a Marvin session when the repo root's `.marvin/agents/briefing.md` names the per-session run folder (`.marvin/runs/<session>/`), the same gate marvin's run-state hooks apply. Anywhere else the mod is a generic subagent panel: no gates, and no band until something calls `progress`.

## Fleet view

Every Marvin session writes a status file, `<its git-dir>/marvin-progress.json`, beside the fleet marker `fleet.md` writes (`marvin-fleet`); a fleet master reads its children's.

- **Writer (every Marvin session).** The git-dir comes from the session's working directory: the `.git` file's `gitdir:` in a worktree, the `.git` folder in the main checkout, else `git rev-parse --absolute-git-dir`. The file (schema `v: 1`) holds the session id, the time, the epic (the marker's key and the flow's title), tasks done/total, the active task with its gate, round and last verdict, the running crew with their costume slugs, the newest 30 agent rows, the main loop's context fill, the estimated spend with its rate label, and the state: `working`, `idle` or `waiting`. Every string is capped (titles and `blocked` at 120 characters); no prompts, transcript text, run-report contents or question bodies. It is written on each change, at most once per 2 s, plus a heartbeat every 60 s: to a temp file, then `mv -f` over the status file. Without `$.process` (CLI only), or when the move fails, it is written directly, which is not atomic: a reader drops a half-written file for one poll. Inside `.git`, it is never committed, and git deletes it with the worktree's admin folder.
- **Waiting for you (⚑).** A main-loop `AskUserQuestion` sets `waiting` with the question's header (else its first line) until it is answered; `ExitPlanMode` shows `plan approval`; a main-loop call whose permission check resolves `ask` shows `permission: <tool>` until the call resolves. The check's verdict is never changed.
- **Reader (the master).** A session whose own git-dir marker says `role=master` (written mid-session, so every Marvin session checks every 5 s) lists `<repo root>/.git/worktrees/*/` every 5 s. For each admin folder whose marker says `role=child` with a valid `epic=`, it reads the status file beside it. Guards: the real path must sit under the (resolved) worktrees folder; a symbolic link (admin folder, marker or status file) is skipped; files over 256 KiB are skipped; the JSON must match the schema, its caps and its closed lists exactly. Whatever fails is dropped and named once in the pane footer. A child is **stale** when its file is more than 3 minutes old (its state is not guessed), **no data** when the marker has no status file (no mod there, or not started yet), and gone when its marker is gone. Two files naming one epic (a predecessor's and its successor's, or two worktrees) make one row: the newer one.
- **Fleet pane** (`marvin-fleet`, opens by itself in a master): per child epic its key and title, a progress bar, `active task › gate round › verdict`, its running crew as small crabs, context %, spend with the rate label, and its state. Waiting rows show `⚑ waiting for you: <header>`, sort first and are never cut; past 8 rows the rest fold into `+n more`. `❓n` counts the child's open and gate questions from marvin's open-questions sidebar (its `questions.list` state, never the bodies); pressing it runs marvin's `/marvin-questions` (a mod cannot open another plugin's pane), or names the command in a toast if that is refused. A row expands into the child's agent rows, read-only, drawn as the agents pane draws them. The agents pane header gets a **Fleet** button in a master, and the fleet pane a **This session** button back.
- **Band.** In a master the progress segment carries `Fleet 2 epics · 5/9 · ⚑1 blocked` (pressing it opens the fleet pane), before the sidebar's `❓`, which stays marvin's.
- **Data only.** A child's strings are escaped into the desktop Svg and drawn as plain text in the terminal; they never reach the master's model (no tool result, no prompt). Not a master: no pane, no segment, and the file is still written, so a later master can read it.

## Avatars

Each `marvin:*` persona declares its own crab in its frontmatter in marvin: `avatar` (costume), `avatar_color` (the costume's accent, `#RRGGBB`; the body keeps the clay), `avatar_motion` and an optional `avatar_sprite` (custom pixel art). marvin's module publishes them in `marvin.personas`; this mod draws them, so a new persona or a new look is a change in marvin, not here. Each field falls back on its own: the declared value, else the persona's tier default, else the generic crab (plain clay body, grey accent, walking only). An unknown costume or motion, a colour that is not `#RRGGBB`, or a sprite past 30 wide or 28 tall or with a palette value that is not `#RRGGBB` falls back for that field alone; the mod checks the published values again before drawing them.

- **Tier defaults**: orchestrator (the main session) a conductor with a baton, heavy an engineer, small a builder, micro a racer, ladder a climber, frontier an astronaut. Subagents that are not Marvin's draw the generic crab; `Explore` keeps upstream's pirate.
- **Vocabulary**: costumes `engineer builder racer detective inspector guard painter scribe ponytail courier climber astronaut conductor generic`, motions `walk turn tap run sweep tick bob scribble swish climb float`. The mod keeps its own copy, narrowed by the lists marvin publishes; a slug it has no art for falls back. A persona file picks from these lists and can never add CSS or SVG.
- **Where**: every panel row draws its run's crab (the terminal a one-cell glyph in the accent colour); the band draws the newest running worker's crab, or the conductor. Only a running crab moves, and `prefers-reduced-motion` stops every motion. A new publish of `marvin.personas` redraws both.

## Tools it adds

- `mcp__marvin-progress__progress`: the flow model above.
- `mcp__marvin-progress__step`: a worker reports its own steps (`done`, `total`, `note`). A worker that does not report shows its context fill in grey instead. The tool is listed up front rather than behind ToolSearch, and every `marvin:*` subagent's brief gets the one-line reporting instruction appended at spawn (marvin's published `step_text`, else a built-in copy; skipped when the brief already names the tool, never added to other subagents).

Cost is a rough estimate from token counts, not a bill. Prices come from the `pricing` table of the companion `token-telemetry` plugin (`$TOKEN_TELEMETRY_DB`, else `~/.claude/telemetry/usage.db`): per model the longest matching prefix, the row with the latest `effective_from` not in the future, cache writes at the 1-hour rate when the row has one. The table is read once a day (cached in the mod's store) and never blocks the session start; until it is read, or when it is missing or busy, the built-in table in `hooks/pricing.ts` is used. The pane says which prices it used next to the total: `est. (rates 2026-11-20)`, `est. (seed rates)` or `est. (built-in rates)`. A model the table has no row for is priced from the built-in table. Haiku 5.5 requests with a prompt over 100,000 tokens (input + cache reads + cache writes) pay the long-prompt rates (0.5 / 2.5 / 0.05 / 1 USD per million) on both paths.

## Settings

`language`: `auto` (default), `en`, `ru` or `he`. `auto` follows Claude Code's `language` setting, then the system locale, and falls back to English. Set it in `/config`.

`autoOpen`: `marvin` (default) or `any`. With `marvin` the panel opens by itself, once per flow, when a `marvin:*` worker starts in a Marvin session or a plan is reported. With `any` it also opens, once per session, when any other subagent starts.

## Install

```
claude plugin install marvin-progress@emprove
```

From the marketplace `Zenosyne-Technologies/emprove-marketplace`; restart Claude Code afterwards. The `marvin` plugin must be installed too.

## Fork origin

Forked from [JohnnyVizz/claude-kit `plugins/savvy-progress`](https://github.com/JohnnyVizz/claude-kit/tree/af8902c493f0a8db6be5e44bb74b567571f7824f/plugins/savvy-progress) v1.2.1 at commit `af8902c493f0a8db6be5e44bb74b567571f7824f`, MIT licensed. Upstream's copyright is kept in `LICENSE`; modifications are Copyright (c) 2026 Emprove Services Kft.
