// The crab's art: Pixel Clawd from DockCrab (Clawdy), a 24×18 crab on a 30×28 grid, one
// costume per slug of the closed vocabulary (progress-panel.md, "Avatars"), plus upstream's
// Explore pirate. The body keeps the brand clay; the declared colour is the costume's accent.
// Each costume draws its prop in the `it` group (the one its motion moves) and a blinking
// accent in `gl`; the motion CSS below is keyed on a closed set of class names, never on
// anything a persona file wrote.

export const CLAY = '#D97757'
export const INK = '#1F1E1D'
const STEEL = '#8E929A'
const WOOD = '#7A4A26'
const DARK_WOOD = '#5A3519'
const PAPER = '#F4F3EE'
const GOLD = '#F5C542'

// `cls` puts a pixel in a named group: `bd` (the default) is the body and its costume,
// `la`/`lb` the leg pairs, `it` the prop its motion moves, `gl` a blinking accent.
export type Fill = (x: number, y: number, w: number, h: number, c: string, cls?: string) => void

// Rows of single characters; a character with no colour in `map` is left empty.
export const stamp = (f: Fill, x: number, y: number, rows: readonly string[], map: Readonly<Record<string, string>>, cls?: string): void =>
  rows.forEach((row, dy) => [...row].forEach((ch, dx) => Object.hasOwn(map, ch) && f(x + dx, y + dy, 1, 1, map[ch] ?? '', cls)))

// `armCls` lets a raised claw travel with the prop it holds.
export const crabBody = (f: Fill, armFront = 0, armCls?: string): void => {
  f(7, 10, 16, 12, CLAY)
  f(3, 14, 4, 4, CLAY)
  f(23, 14 + armFront, 4, 4, CLAY, armCls)
  f(9, 12, 2, 2, INK)
  f(19, 12, 2, 2, INK)
  f(7, 22, 2, 4, CLAY, 'la')
  f(17, 22, 2, 4, CLAY, 'la')
  f(11, 22, 2, 4, CLAY, 'lb')
  f(21, 22, 2, 4, CLAY, 'lb')
}

// A cap of the accent with a dark brim, shared by builder, inspector and courier.
const cap = (f: Fill, t: string, brim = INK): void =>
  stamp(f, 7, 6, ['.....tttttt.....', '...tttttttttt...', '..tttttttttttt..', 'kkkkkkkkkkkkkkkkkkk'], { t, k: brim })

export const COSTUME_ART: Readonly<Record<string, (f: Fill, t: string) => void>> = {
  // Engineer (upstream's careful): hard hat, the wrench turns a bolt.
  engineer: (f, t) => {
    crabBody(f)
    stamp(f, 6, 4, ['.....yyyyyyyy.....', '...yyyyyhhyyyyy...', '..yyyyyyhhyyyyyy..', '..yyyyyyhhyyyyyy..', '.yyyyyyyhhyyyyyyy.', 'dddddddddddddddddd'], { y: GOLD, h: '#FBE08A', d: '#C99A1E' })
    f(13, 5, 4, 2, t)
    stamp(f, 0, 10, ['.s.s', 'sss.', '.s..', '.s..'], { s: STEEL }, 'it')
  },
  // Builder: a cap and a raised hammer that taps.
  builder: (f, t) => {
    crabBody(f, -4, 'it')
    cap(f, t)
    stamp(f, 23, 1, ['gggggg', 'gggggg', '..b...', '..b...', '..b...', '..b...', '..b...', '..b...', '..b...'], { g: STEEL, b: WOOD }, 'it')
  },
  // Racer (upstream's light): helmet in the accent, the checkered flag flutters.
  racer: (f, t) => {
    crabBody(f, -4)
    stamp(f, 6, 5, ['....rrrrrrrrrr....', '..rrrrrrwwrrrrrr..', '.rrrrrrrwwrrrrrrr.', '.rrrrrrrwwrrrrrrr.', '.rrrrrrrwwrrrrrrr.', '.kkkkkkkkkkkkkkkkr'], { r: t, w: '#F8F6F1', k: INK })
    f(25, 1, 1, 9, STEEL)
    stamp(f, 26, 1, ['wkwk', 'kwkw', 'wkwk'], { w: '#F8F6F1', k: INK }, 'it')
  },
  // Detective (upstream's heavy): deerstalker with an accent band; the magnifier sweeps and glints.
  detective: (f, t) => {
    crabBody(f, -4, 'it')
    stamp(f, 6, 3, ['......bbbbbb......', '....bbcbbcbbbb....', '...bbbbbbbbbbbb...', '..bcbbcbbcbbcbbb..', '.bbbbbbbbbbbbbbbb.', 'dddddddddddddddddd'], { b: WOOD, c: '#A0703F', d: DARK_WOOD })
    f(6, 9, 18, 1, t)
    stamp(f, 23, 1, ['.kkk.', 'k...k', 'k...k', 'k...k', '.kkk.'], { k: '#3A3A3C' }, 'it')
    f(24, 2, 3, 3, 'rgba(169,214,245,.7)', 'it')
    f(25, 6, 1, 4, WOOD, 'it')
    f(24, 2, 1, 1, '#fff', 'gl')
  },
  // Inspector: a cap and a clipboard of ticked rows in the accent.
  inspector: (f, t) => {
    crabBody(f, -4, 'it')
    cap(f, t)
    stamp(f, 23, 1, ['..kk..', 'bbbbbb', 'bwwwwb', 'bwtwwb', 'btwwwb', 'bwwwwb', 'bwwtwb', 'bwtwwb', 'bbbbbb'], { b: WOOD, w: PAPER, k: INK, t }, 'it')
  },
  // Guard: a helmet with an accent plume and a shield that bobs.
  guard: (f, t) => {
    crabBody(f)
    stamp(f, 6, 4, ['........tt........', '.......tttt.......', '.....gggggggg.....', '...gggggggggggg...', '..gggggggggggggg..', '.kkkkkkkkkkkkkkkk.'], { t, g: STEEL, k: '#5A5D63' })
    stamp(f, 22, 8, ['kkkkkkk', 'kttwttk', 'kttwttk', 'kwwwwwk', 'kttwttk', '.ktwtk.', '..kwk..', '...k...'], { k: '#3A3A3C', t, w: PAPER }, 'it')
  },
  // Painter: a beret and a raised brush dipped in the accent.
  painter: (f, t) => {
    crabBody(f, -4, 'it')
    stamp(f, 7, 5, ['.........t......', '...tttttttttt....', '.tttttttttttttt..', 'tttttttttttttttt.', '.tttttttttttttt..'], { t })
    stamp(f, 24, 0, ['.tt.', 'tttt', '.gg.', '.bb.', '.bb.', '.bb.', '.bb.', '.bb.', '.bb.', '.bb.'], { t, g: '#C9CCD2', b: WOOD }, 'it')
  },
  // Scribe: a soft cap and a quill in the accent that scribbles.
  scribe: (f, t) => {
    crabBody(f, -4, 'it')
    stamp(f, 6, 6, ['....tttttttttt....', '..tttttttttttttt..', '.dddddddddddddddd.'], { t, d: DARK_WOOD })
    stamp(f, 22, 2, ['.....tt', '....ttt', '...ttt.', '..ttt..', '.tkt...', '.k.....', 'k......'], { t, k: INK }, 'it')
  },
  // Ponytail: hair gathered by an accent tie; the tail swishes.
  ponytail: (f, t) => {
    crabBody(f)
    stamp(f, 7, 7, ['..hhhhhhhhhhhh..', '.hhhhhhhhhhhhhhh', 'hhhhhhhhhhhhhhhh'], { h: DARK_WOOD })
    stamp(f, 1, 7, ['....tt', '.hhhtt', 'hhhh..', 'hhh...', 'hh....', 'h.....'], { h: DARK_WOOD, t }, 'it')
  },
  // Courier: a cap and an envelope, sealed in the accent, that bobs.
  courier: (f, t) => {
    crabBody(f, -4, 'it')
    cap(f, t)
    stamp(f, 22, 4, ['kkkkkkk', 'kkwwwkk', 'kwkwkwk', 'kwwtwwk', 'kkkkkkk'], { w: PAPER, k: '#6B6B68', t }, 'it')
  },
  // Climber: a helmet in the accent with a headlamp, and a rope up the raised claw.
  climber: (f, t) => {
    crabBody(f, -4, 'it')
    stamp(f, 6, 5, ['.....tttttttt.....', '...tttttttttttt...', '..tttttttttttttt..', '..tttttttttttttt..', '.kkkkkkkkkkkkkkkk.'], { t, k: INK })
    f(14, 6, 2, 2, '#FBE08A', 'gl')
    stamp(f, 24, 0, ['.r.', 'rrr', '.r.', '.r.', 'rrr', '.r.', '.r.', 'rrr', '.r.', '.r.'], { r: '#C9A36A' }, 'it')
  },
  // Astronaut (upstream's fable): glass dome, an antenna tipped in the accent and a blinking star.
  astronaut: (f, t) => {
    crabBody(f)
    f(6, 7, 18, 1, '#E6E8EE'); f(5, 8, 1, 14, '#E6E8EE'); f(24, 8, 1, 14, '#E6E8EE'); f(6, 22, 18, 1, '#C9CCD2')
    f(6, 8, 18, 14, 'rgba(169,214,245,.32)'); f(8, 9, 2, 1, '#fff'); f(8, 10, 1, 2, '#fff')
    f(14, 4, 2, 3, '#C9CCD2'); f(14, 2, 2, 2, t, 'gl'); f(13, 18, 4, 2, t)
    f(27, 3, 1, 3, GOLD, 'it'); f(26, 4, 3, 1, GOLD, 'it')
  },
  // Conductor (the main session): maestro hair, an accent bow tie, and a baton.
  conductor: (f, t) => {
    crabBody(f, -4, 'it')
    stamp(f, 7, 7, ['...ssssssssss...', '.ssssssssssssss.', 'ssssssssssssssss'], { s: '#C9CCD2' })
    stamp(f, 12, 18, ['tt..tt', 'tttttt', 'tt..tt'], { t })
    stamp(f, 23, 3, ['......w', '.....w.', '....w..', '...w...', '..w....', '.k.....', 'kk.....'], { w: '#9A9A96', k: INK }, 'it')
  },
  // The generic crab: the plain clay body, no costume.
  generic: f => crabBody(f),
  // Explore (upstream's pirate, kept for the built-in Explore agent): the cutlass fences.
  explore: f => {
    crabBody(f)
    stamp(f, 5, 3, ['.kk..............kk.', '.kkk....kkkk....kkk.', '..kkkkkkkwwkkkkkkk..', '..kkkkkkkkkkkkkkkk..', '.gggggggggggggggggg.'], { k: '#55514C', w: '#F8F6F1', g: GOLD })
    f(7, 11, 11, 1, INK); f(18, 11, 4, 3, INK)
    f(27, 6, 1, 9, '#C9CCD2', 'it'); f(26, 15, 3, 1, WOOD, 'it')
  },
}

// The terminal draws no pixels: each costume is one single-cell glyph in the accent.
export const GLYPH = {
  engineer: '⚙', builder: '⚒', racer: '⚑', detective: '⌕', inspector: '☑', guard: '⛨', painter: '✎',
  scribe: '✒', ponytail: '∫', courier: '✉', climber: '⇡', astronaut: '✦', conductor: '♪', generic: '▣', explore: '⚔',
} as const satisfies Record<string, string>
export const glyphOf = (costume: string): string => (GLYPH as Record<string, string>)[costume] ?? GLYPH.generic

// Pure CSS, run by the compositor: no redraws. Periods divide one second, so the
// once-a-second redraw of a running row restarts them in phase. Every animation is keyed
// on `.run` (a moving crab), and `prefers-reduced-motion` stops all of them at once.
// `m-<motion>` moves the `it` prop; walk is the legs alone.
export const CRAB_CSS = `<style>
.run .la{animation:st .5s steps(1) infinite}.run .lb{animation:st .5s steps(1) infinite -.25s}
.run .bd{animation:bob .5s steps(1) infinite -.125s}
.run .gl{animation:blink 1s steps(1) infinite}
.run g{transform-box:fill-box}
@keyframes st{50%{transform:translateY(-1px)}}@keyframes bob{50%{transform:translateY(1px)}}@keyframes blink{50%{opacity:.15}}
.m-turn.run .it{transform-origin:100% 100%;animation:twist .5s ease-in-out infinite}
@keyframes twist{50%{transform:rotate(-35deg)}}
.m-tap.run .it{transform-origin:0 100%;animation:tap .5s ease-in infinite}
@keyframes tap{0%,60%{transform:rotate(0)}30%{transform:rotate(-28deg)}}
.m-run.run .la{animation-duration:.25s}.m-run.run .lb{animation-duration:.25s;animation-delay:-.125s}
.m-run.run .it{transform-origin:0 50%;animation:wave .25s steps(1) infinite}
@keyframes wave{50%{transform:skewY(-12deg) scaleX(.85)}}
.m-sweep.run .it{animation:scan 1s steps(1) infinite}
@keyframes scan{25%{transform:translate(-1px,1px)}50%{transform:translate(-2px,2px)}75%{transform:translate(-1px,1px)}}
.m-tick.run .it{transform-origin:50% 100%;animation:tick 1s steps(1) infinite}
@keyframes tick{50%{transform:rotate(-8deg) translateY(-1px)}}
.m-bob.run .it{animation:lift 1s ease-in-out infinite}
@keyframes lift{50%{transform:translateY(-2px)}}
.m-scribble.run .it{animation:scrib .25s steps(1) infinite}
@keyframes scrib{25%{transform:translate(1px,0)}50%{transform:translate(1px,1px)}75%{transform:translate(0,1px)}}
.m-swish.run .it{transform-origin:100% 0;animation:swish 1s ease-in-out infinite}
@keyframes swish{50%{transform:rotate(18deg)}}
.m-climb.run{animation:climb .5s steps(1) infinite}
.m-climb.run .it{animation:lift .5s steps(1) infinite -.25s}
@keyframes climb{50%{transform:translateY(-2px)}}
.m-float.run{animation:float 1s ease-in-out infinite}
.m-float.run .la,.m-float.run .lb,.m-float.run .bd{animation:none}
.m-float.run .it{animation:blink .5s steps(1) infinite -.25s}
@keyframes float{50%{transform:translateY(-2px)}}
@media (prefers-reduced-motion: reduce){.run,.run *{animation:none!important}}
</style>`
