// The kit literals this mod depends on that are not in marvin's contract file (kit-contract.ts,
// vendored verbatim, holds the rest). Each names its owner in the kit; a change there is
// copied here, by hand, in the same release.

/**
 * The per-session run folder a Marvin repo's briefing names: the run-state hooks' own gate
 * (owners: templates/marvin/agents/briefing.md item 11, and scripts/marvin-runs-sync.sh
 * --session-start, which detects a Marvin session by this literal).
 */
export const SESSION_LITERAL = '.marvin/runs/<session>/'

/**
 * The shape tag marvin keeps `marvin.questions.list` under (owner: hooks/questions/pane.tsx,
 * its `atom(..., { shape: 'list-1' })`). A read under another tag finds the value absent,
 * so a bump there reads as "no questions" here until this is bumped too.
 */
export const QUESTIONS_SHAPE = 'list-1'
