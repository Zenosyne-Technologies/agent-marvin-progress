# Changelog

## [0.4.0] — 2026-12-03

### Added
- The sub-session view, for marvin 0.50.0's sub-session mode (the role marker's exact `mode=sub` line; no `mode` line or any other value is fleet). The fleet pane is titled `Sub-sessions · <milestone>` (ru `Подсессии`, he `תת-סשנים`), a row per unit, the milestone from the orchestrator's own flow; its buttons read **Sub-sessions** and the band's segment `Sub-sessions 3 · 5/9`.
- A RAM column per row, read from the resource gate's snapshot (`<main checkout's git-dir>/marvin-resource.json`; the mod never runs the gate): the unit's worktree memory and share of the host, `⚠` past the run budget, `RAM –` with nothing measured. Guarded (no link, at most 64 KiB, `v: 1`, every field checked, strings clipped); without a valid snapshot the column is hidden.
- In the orchestrator's agents pane, each unit's running agents under a heading per unit, after its own runs; finished runs left out. Read from the unit's status file, never shown to the model.
- On the band, `units x/y` before the orchestrator's own task count: a task keyed by a unit's epic is a unit, and stays one once its worktree is swept.

### Changed
- `hooks/kit-contract.ts` re-vendored from marvin's `contract.ts` (kit commit `dacc6b5`): `MARKER_MODES` and `SUB_PANE_TITLE`.

## [0.3.2] — 2026-12-02

### Changed
- The agents panel, made bolder after an Impeccable critique (19/36). A running run is staged: a tile tinted in its tier's colour, a large walking crab, the dispatch as the headline, and its steps as beads.
- A finished run folds to a two-line ledger entry with no bar: cost and time beside the dispatch, then persona and tier, a verdict chip and `✓` with its last note. Errors read in red. Long Done lists take about a third less height.
- Each issue's gate pipeline is drawn as connected nodes, naming the gate in play.
- The header keeps the epic's title when it closes and splits the spend by tier in one bar, with the rates as its legend's caption.
- The desktop's Details press is always in view on every row; nothing is revealed by hover. The open drawer lists only what the row does not already say.
- Planned rows read clearly; a task with no planned persona says `unassigned`.
- The terminal draws no bar on a finished run. The compact strip marks a failed run.

### Fixed
- The band's details said "Nothing running" while the agents panel showed an agent running. A run whose brief carried no parseable run path was matched to no task, so its task stayed up next and planned, and the band's crew counted it twice. Runs now match a task by their run path, else by the known task key heading their description, everywhere. The details' Running column lists the live runs, the same set as the agents panel, including a run that matches no task.
- Tier-coloured text met WCAG AA on neither pane scheme (3.2–4.3:1), nor did the planned rows' meta. Tier text is now drawn in each tier's own hue, deepened or lifted per scheme to at least 4.5:1.
- Rows carry a full screen-reader description instead of `name: model, state`; the decorative grid is gone.

## [0.3.1] — 2026-12-02

### Added
- The Marvin widget on the desktop app: in a Marvin session drawn only on the desktop, a small pane opens once in the widget seat (session rail or corner) with "Marvin is active", the epic's `x/y` and a dot per task (or idle and the last epic), the running agents, and buttons to the Agents pane and, in a fleet master, the Fleet view. Never on a terminal, never outside Marvin. There is no API for a row in the desktop's Environment section, so none is added.

### Changed
- Details is now **Show**/**Hide** at the right end of the band, which grows the band in place (the usage band's way) instead of opening a pane: the tasks behind `x/y` sit directly under the progress row in columns under small-caps labels: Progress (the count, a dot per task), Running (tiles with dotted step bars, live first), Up next, and Done as a faded strip. The height is capped and overflow summarised as `+n more`. Kept per session in `$.state`.
- The idle band's Show grows it to the last epic's summary, or to the idle card before any epic.
- `/marvin-tasks` toggles the band's details instead of a pane.

### Removed
- The Details pane (`marvin-tasks`). `/marvin-agents` and the agents panel are unchanged.

### Fixed
- A background tick, status-file write or rates read that lands while the module unloads (a reload, the session's end) no longer surfaces as an unhandled rejection.

## [0.3.0] — 2026-12-02

### Added
- A **Details** button on the band opens the tasks behind its `x/y`: a header with the count, a bar segment per task and the counts by state, then one row per planned task with its state icon (done checked, running, waiting), key, title, size chip and persona in its tier's colour; a running task adds its gate, round and the live run's step bar and note. Desktop draws it, the terminal and mobile show it as text.
- `/marvin-tasks` toggles the same view (`/marvin-tasks open` opens it). It opens with a dialog's manners (it takes the keys, `Esc` closes it): the hooks API has no true modal.
- In a Marvin session the band is always shown: with nothing in play (before the first report, or once an epic finished and nothing still runs) it is one quiet idle row, the resting conductor crab, `Marvin · idle`, the epic last finished (`last: <epic> ✓ 6/6`) and Details, whose view shows an idle card or that epic's summary. Without Marvin the band still shows only while there is progress.

### Changed
- Beside the band's crab, `×N` counts only what is still in play: the runs going now plus the open tasks no run is on. Closed tasks and finished runs drop off the band, crab included; `x/y` stays the overall measure. Closed tasks stay in the Details view, checked and faded.

### Removed
- The band's `✕`. Nothing hides the band while there is progress (in a Marvin session it never leaves; elsewhere it leaves when there is no progress, a finished epic keeping its `Done` row until a new flow), and Claude Code's own `[-]` still collapses it. A dismissal stored by 0.2.x is ignored.

## [0.2.1] — 2026-12-01

### Changed
- Every run's second line now leads with its persona and tier in the tier's colour, `validator-completion · heavy · Opus 5.5 · medium`, on every surface and in the fleet pane's child runs; planned tasks lead with their planned persona. A Marvin persona is shown bare, any other agent by its own type. A narrow row drops the effort first, then the model, never the persona or the tier.
- The desktop's collapsed strip is one drawing again, as in 0.1.0.

### Removed
- The hover name chip (agents pane, band, fleet pane). It drew over the card's own lines; the persona is now on the card itself. The desktop card's `▸ Details` button still shows on hover.

### Fixed
- A finished run that reported steps read `0/4` beside a full bar; it now shows `✓` with its last step note.
- The desktop card's `▸ Details` button sat outside the card's frame at the pane's edge; it now sits inside, clear of the status mark.
- The cost tile cut its label (`Cost · est. (rates 202…`); it reads `Cost (est.)`, with the rate label in full beside *Collapse* and on each open card.

## [0.2.0] — 2026-12-01

### Added
- Hover names (desktop and mobile): a pointer on an agent's card, a crab of the collapsed strip, the band's segment or a fleet row shows a chip naming the persona and its tier. Drawn hidden and absolutely placed, so nothing moves; the terminal shows none.
- Agent cards: a press opens a run's detail view with its issue and task, dispatch description, gate, rung, round and verdict, persona and tier, model and effort, step bar and note, start time and elapsed, context, tokens and estimated cost, and the run-report path. Terminal and mobile press the row's title; desktop presses a `▸ Details` button that appears on hover. Fleet child runs open the same card.
- The run-report path is read from the brief at spawn and kept for the session only (never in the fleet status file). No other brief text is stored.

### Changed
- The collapsed agents strip on desktop draws one tile per crab (so each crab can name itself), with the totals as a line beneath.
- A run row's title line on the terminal and mobile is now a button, prefixed `▸`/`▾`.

## [0.1.0] — 2026-11-30

First release: a fork of savvy-progress v1.2.1 (JohnnyVizz/claude-kit `plugins/savvy-progress` at af8902c, MIT), re-keyed to Marvin.

### Added
- A live band above the prompt: milestone · epic · tasks done/planned · the active task's key and gate. Progress comes first and marvin's `❓ N` last. Before Claude Code 2.1.330 they share one row; from 2.1.330 each mod draws its own row and an `AbovePromptList` hook moves the progress row first.
- The agents pane (`/marvin-agents`): every `marvin:*` run grouped under its issue key, with a gate strip, rung and attempt, steps, context, tokens, estimated cost and time.
- Gates and rounds derived from each brief's own run-report path. Validator verdicts are read from the `VERDICT:` line (completion and security `PASS|FAIL`; visual `PASS|NOTES`, never blocking).
- Tiers, models and crab avatars from marvin's published `marvin.personas`, falling back per field to tier defaults and then a generic crab.
- Step reporting appended to every `marvin:*` brief and held to the kit's reserved-line rule.
- Pricing from token-telemetry's `pricing` table, cached daily and read after session start, labelled `est. (rates <date>)`, `est. (seed rates)` or `est. (built-in rates)`.
- The fleet view. Each Marvin session writes `<git-dir>/marvin-progress.json`. A fleet master shows a Fleet pane (`/marvin-fleet`) and a band segment; blocked children show ⚑ and sort first, and `❓n` counts the sidebar's open questions.
- `hooks/kit-contract.ts`: marvin's `hooks/progress/contract.ts`, vendored verbatim and guarded by a drift test.
- CI (`.github/workflows/ci.yml`) runs `claude plugin validate .` and `claude plugin test .` on Claude Code 2.1.318 and 2.1.330 (blocking) and on `latest` (canary).
 — 2026-12-02

### Changed
- The agents panel, made bolder after an Impeccable critique (19/36). A running run is staged: a tile tinted in its tier's colour, a large walking crab, the dispatch as the headline, and its steps as beads.
- A finished run folds to a two-line ledger entry with no bar: cost and time beside the dispatch, then persona and tier, a verdict chip and `✓` with its last note. Errors read in red. Long Done lists take about a third less height.
- Each issue's gate pipeline is drawn as connected nodes, naming the gate in play.
- The header keeps the epic's title when it closes and splits the spend by tier in one bar, with the rates as its legend's caption.
- The desktop's Details press is always in view on every row; nothing is revealed by hover. The open drawer lists only what the row does not already say.
- Planned rows read clearly; a task with no planned persona says `unassigned`.
- The terminal draws no bar on a finished run. The compact strip marks a failed run.

### Fixed
- The band's details said "Nothing running" while the agents panel showed an agent running. A run whose brief carried no parseable run path was matched to no task, so its task stayed up next and planned, and the band's crew counted it twice. Runs now match a task by their run path, else by the known task key heading their description, everywhere. The details' Running column lists the live runs, the same set as the agents panel, including a run that matches no task.
- Tier-coloured text met WCAG AA on neither pane scheme (3.2–4.3:1), nor did the planned rows' meta. Tier text is now drawn in each tier's own hue, deepened or lifted per scheme to at least 4.5:1.
- Rows carry a full screen-reader description instead of `name: model, state`; the decorative grid is gone.

## [0.3.1] — 2026-12-02

### Added
- The Marvin widget on the desktop app: in a Marvin session drawn only on the desktop, a small pane opens once in the widget seat (session rail or corner) with "Marvin is active", the epic's `x/y` and a dot per task (or idle and the last epic), the running agents, and buttons to the Agents pane and, in a fleet master, the Fleet view. Never on a terminal, never outside Marvin. There is no API for a row in the desktop's Environment section, so none is added.

### Changed
- Details is now **Show**/**Hide** at the right end of the band, which grows the band in place (the usage band's way) instead of opening a pane: the tasks behind `x/y` sit directly under the progress row in columns under small-caps labels: Progress (the count, a dot per task), Running (tiles with dotted step bars, live first), Up next, and Done as a faded strip. The height is capped and overflow summarised as `+n more`. Kept per session in `$.state`.
- The idle band's Show grows it to the last epic's summary, or to the idle card before any epic.
- `/marvin-tasks` toggles the band's details instead of a pane.

### Removed
- The Details pane (`marvin-tasks`). `/marvin-agents` and the agents panel are unchanged.

### Fixed
- A background tick, status-file write or rates read that lands while the module unloads (a reload, the session's end) no longer surfaces as an unhandled rejection.

## [0.3.0] — 2026-12-02

### Added
- A **Details** button on the band opens the tasks behind its `x/y`: a header with the count, a bar segment per task and the counts by state, then one row per planned task with its state icon (done checked, running, waiting), key, title, size chip and persona in its tier's colour; a running task adds its gate, round and the live run's step bar and note. Desktop draws it, the terminal and mobile show it as text.
- `/marvin-tasks` toggles the same view (`/marvin-tasks open` opens it). It opens with a dialog's manners (it takes the keys, `Esc` closes it): the hooks API has no true modal.
- In a Marvin session the band is always shown: with nothing in play (before the first report, or once an epic finished and nothing still runs) it is one quiet idle row, the resting conductor crab, `Marvin · idle`, the epic last finished (`last: <epic> ✓ 6/6`) and Details, whose view shows an idle card or that epic's summary. Without Marvin the band still shows only while there is progress.

### Changed
- Beside the band's crab, `×N` counts only what is still in play: the runs going now plus the open tasks no run is on. Closed tasks and finished runs drop off the band, crab included; `x/y` stays the overall measure. Closed tasks stay in the Details view, checked and faded.

### Removed
- The band's `✕`. Nothing hides the band while there is progress (in a Marvin session it never leaves; elsewhere it leaves when there is no progress, a finished epic keeping its `Done` row until a new flow), and Claude Code's own `[-]` still collapses it. A dismissal stored by 0.2.x is ignored.

## [0.2.1] — 2026-12-01

### Changed
- Every run's second line now leads with its persona and tier in the tier's colour, `validator-completion · heavy · Opus 5.5 · medium`, on every surface and in the fleet pane's child runs; planned tasks lead with their planned persona. A Marvin persona is shown bare, any other agent by its own type. A narrow row drops the effort first, then the model, never the persona or the tier.
- The desktop's collapsed strip is one drawing again, as in 0.1.0.

### Removed
- The hover name chip (agents pane, band, fleet pane). It drew over the card's own lines; the persona is now on the card itself. The desktop card's `▸ Details` button still shows on hover.

### Fixed
- A finished run that reported steps read `0/4` beside a full bar; it now shows `✓` with its last step note.
- The desktop card's `▸ Details` button sat outside the card's frame at the pane's edge; it now sits inside, clear of the status mark.
- The cost tile cut its label (`Cost · est. (rates 202…`); it reads `Cost (est.)`, with the rate label in full beside *Collapse* and on each open card.

## [0.2.0] — 2026-12-01

### Added
- Hover names (desktop and mobile): a pointer on an agent's card, a crab of the collapsed strip, the band's segment or a fleet row shows a chip naming the persona and its tier. Drawn hidden and absolutely placed, so nothing moves; the terminal shows none.
- Agent cards: a press opens a run's detail view with its issue and task, dispatch description, gate, rung, round and verdict, persona and tier, model and effort, step bar and note, start time and elapsed, context, tokens and estimated cost, and the run-report path. Terminal and mobile press the row's title; desktop presses a `▸ Details` button that appears on hover. Fleet child runs open the same card.
- The run-report path is read from the brief at spawn and kept for the session only (never in the fleet status file). No other brief text is stored.

### Changed
- The collapsed agents strip on desktop draws one tile per crab (so each crab can name itself), with the totals as a line beneath.
- A run row's title line on the terminal and mobile is now a button, prefixed `▸`/`▾`.

## [0.1.0] — 2026-11-30

First release: a fork of savvy-progress v1.2.1 (JohnnyVizz/claude-kit `plugins/savvy-progress` at af8902c, MIT), re-keyed to Marvin.

### Added
- A live band above the prompt: milestone · epic · tasks done/planned · the active task's key and gate. Progress comes first and marvin's `❓ N` last. Before Claude Code 2.1.330 they share one row; from 2.1.330 each mod draws its own row and an `AbovePromptList` hook moves the progress row first.
- The agents pane (`/marvin-agents`): every `marvin:*` run grouped under its issue key, with a gate strip, rung and attempt, steps, context, tokens, estimated cost and time.
- Gates and rounds derived from each brief's own run-report path. Validator verdicts are read from the `VERDICT:` line (completion and security `PASS|FAIL`; visual `PASS|NOTES`, never blocking).
- Tiers, models and crab avatars from marvin's published `marvin.personas`, falling back per field to tier defaults and then a generic crab.
- Step reporting appended to every `marvin:*` brief and held to the kit's reserved-line rule.
- Pricing from token-telemetry's `pricing` table, cached daily and read after session start, labelled `est. (rates <date>)`, `est. (seed rates)` or `est. (built-in rates)`.
- The fleet view. Each Marvin session writes `<git-dir>/marvin-progress.json`. A fleet master shows a Fleet pane (`/marvin-fleet`) and a band segment; blocked children show ⚑ and sort first, and `❓n` counts the sidebar's open questions.
- `hooks/kit-contract.ts`: marvin's `hooks/progress/contract.ts`, vendored verbatim and guarded by a drift test.
- CI (`.github/workflows/ci.yml`) runs `claude plugin validate .` and `claude plugin test .` on Claude Code 2.1.318 and 2.1.330 (blocking) and on `latest` (canary).
