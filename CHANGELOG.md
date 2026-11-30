# Changelog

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
