# marvin-progress

A Claude Code mod: a live progress band above the prompt and a panel of subagents, for [Marvin](https://github.com/Zenosyne-Technologies/agent-operating-kit) (the Agentic Operating System). An optional companion of the `marvin` plugin: it declares `dependencies: ["marvin"]` and does not load without it.

- **Progress band**: the flow's title, phase, accepted tasks out of planned, and a button with the crew size that opens the panel. It appears once something reports progress.
- **Agents panel** (`/marvin-agents` toggles it; `/marvin-agents open` opens it or brings it forward without toggling): running, finished and planned subagents with model, effort, task progress, context, estimated cost and time. `prefers-reduced-motion` stops the animations.
- **Fleet view** (`/marvin-fleet`): a stub for now; it says the view is not built yet.

Slash commands cannot be namespaced by a mod, hence the `marvin-` prefix.

## Tools it adds

- `mcp__marvin-progress__progress`: the orchestrator reports the plan, phase and accepted tasks. Only the main session can: a call from a subagent is ignored.
- `mcp__marvin-progress__step`: a worker reports its own steps (`done`, `total`, `note`). A worker that does not report shows its context fill in grey instead. The tool is listed up front rather than behind ToolSearch.

Cost is a rough estimate from token counts and a built-in per-model price table (`PRICES` in `hooks/register.tsx`), not a bill.

## Settings

`language`: `auto` (default), `en`, `ru` or `he`. `auto` follows Claude Code's `language` setting, then the system locale, and falls back to English. Set it in `/config`.

`autoOpen`: `marvin` (default) or `any`. With `marvin` the panel opens by itself when a Marvin worker starts or a plan is reported. With `any` it also opens, once per session, when any other subagent starts.

## Install

```
claude plugin install marvin-progress@emprove
```

From the marketplace `Zenosyne-Technologies/emprove-marketplace`; restart Claude Code afterwards. The `marvin` plugin must be installed too.

## Fork origin

Forked from [JohnnyVizz/claude-kit `plugins/savvy-progress`](https://github.com/JohnnyVizz/claude-kit/tree/af8902c493f0a8db6be5e44bb74b567571f7824f/plugins/savvy-progress) v1.2.1 at commit `af8902c493f0a8db6be5e44bb74b567571f7824f`, MIT licensed. Upstream's copyright is kept in `LICENSE`; modifications are Copyright (c) 2026 Emprove Services Kft.
