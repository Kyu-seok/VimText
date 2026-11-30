// The sweep's known differences from Neovim (tests/e2e/sweep.spec.ts): each a
// row, the Field kinds it holds on, VimText's exact result there, and why. The
// sweep expects that result where an exception names the row and kind, and
// Neovim's everywhere else, so a difference that changes, or goes away, fails
// the sweep until this table says so.
import type { SweepResult } from "./oracle";

/** A Field kind the sweep drives (tests/e2e/sweep.spec.ts). */
export type SweepKind = "textarea" | "input" | "contenteditable" | "monaco" | "monaco edit-context";

export interface SweepException {
  /** The row's name (tests/sweep/cases.ts). */
  row: string;
  kinds: readonly SweepKind[];
  /** VimText's result on those kinds. */
  got: SweepResult;
  /** An issue, or the decision in DESIGN.md that makes it so. */
  why: string;
}

/** The reasons, one per issue or decision. */
const WHY = [
  "Engine, #133: Insert-mode Ctrl-W and Ctrl-U delete past the start of the Insert; a count with O and Ctrl-O",
  'A Single-line Field holds no line break (DESIGN.md "Single-line Fields"): it is stripped',
  'Insert typing is the Field\'s own (DESIGN.md "Ownership of text, by Mode"): a native Enter has no autoindent, Monaco closes the brace and indents',
  "VimText, #142: contenteditable: an arrow key typed while VimText's write settles goes to the stale caret",
  "A key the Field takes, #141: Insert-mode Ctrl-T and Ctrl-D reach the Field instead of indenting",
  'Ctrl-c is never forwarded to the engine, as it copies on Windows (docs/engine-seams.md "Key names"): Insert goes on',
  "Engine, #139: = and O indent with no language, and >> by two spaces",
  "Engine, #131: the cursor after a yank, and after a characterwise P",
  "Engine, #137: k and j at the text's edges, } at the end, g_, d; with no f, dv, an exclusive motion ending in column 0, Ctrl-Y",
  "Engine, #138: U, and where u leaves the cursor",
  "Engine, #130: a linewise delete that reaches the last line leaves the line break above it",
  "Engine, #134: text objects a\" and a' leave the white space, a count on i( and the tag objects it, at",
  "Engine, #140: a search for ] throws, and a contenteditable Field loses its caret after",
  "Engine, #132: Replace mode's Backspace, Ctrl-W, Ctrl-U, Ctrl-R, Ctrl-O, a count and .",
  "Engine, #135: Visual-mode J, C, S, ~ u U and $, and the cursor after Visual-block commands",
  "Engine, #136: Ctrl-A and Ctrl-X in Visual mode, and g Ctrl-A",
  "VimText, #143: on a contenteditable Field an Enter in Replace mode is lost while the write before it settles; #73 left it the page's key",
] as const;

export const sweepExceptions: readonly SweepException[] = [
  {
    row: "Insert: 2Ohi<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["hi", "hi", "the quick brown fox", "jumps over the lazy dog", "third line here"],
      cursor: [0, 1],
    },
    why: WHY[0],
  },
  {
    row: "Insert: 3ihi<C-o>x<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the hihihiuick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 9] },
    why: WHY[0],
  },
  {
    row: "Insert: A {<CR>}<Esc> on line 0:0",
    kinds: ["input"],
    got: { text: ["the quick brown fox jumps {}"], cursor: [0, 27] },
    why: WHY[1],
  },
  {
    row: "Insert: A {<CR>}<Esc> on line 0:0",
    kinds: ["monaco"],
    got: { text: ["the quick brown fox jumps {", "  }", "}"], cursor: [1, 2] },
    why: WHY[2],
  },
  {
    row: "Insert: A {<CR>}<Esc> on line 0:0",
    kinds: ["monaco edit-context"],
    got: { text: ["the quick brown fox jumps {", "    }", "}"], cursor: [1, 4] },
    why: WHY[2],
  },
  {
    row: "Insert: A<CR>x<Esc> on indent 1:4",
    kinds: ["contenteditable", "textarea"],
    got: { text: ["  if x:", "    y = 1", "x", "  end"], cursor: [2, 0] },
    why: WHY[2],
  },
  {
    row: "Insert: ahi <C-w><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the uick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 3] },
    why: WHY[0],
  },
  {
    row: "Insert: Ahi<C-u><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["", "jumps over the lazy dog", "third line here"], cursor: [0, 0] },
    why: WHY[0],
  },
  {
    row: "Insert: ahi<Left>X<Esc> on prose 0:4",
    kinds: ["contenteditable"],
    got: { text: ["the qhiXuick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 7] },
    why: WHY[3],
  },
  {
    row: "Insert: i<C-d><Esc> on indent 1:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["  if x:", "     = 1", "  end"], cursor: [1, 3] },
    why: WHY[4],
  },
  {
    row: "Insert: i<C-d><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the uick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 3] },
    why: WHY[4],
  },
  {
    row: "Insert: i<C-t><Esc> on indent 1:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["  if x:", "   y  = 1", "  end"], cursor: [1, 4] },
    why: WHY[4],
  },
  {
    row: "Insert: i<C-t><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["theq uick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 4] },
    why: WHY[4],
  },
  {
    row: "Insert: ihi<C-c> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["the hiquick brown fox", "jumps over the lazy dog", "third line here"],
      cursor: [0, 6],
      mode: "INSERT",
    },
    why: WHY[5],
  },
  {
    row: "Insert: ihi<Down>X<Esc> on prose 0:4",
    kinds: ["contenteditable"],
    got: { text: ["the hiXquick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 6] },
    why: WHY[3],
  },
  {
    row: "Insert: Ox<Esc> on indent 1:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["  if x:", "  x", "    y = 1", "  end"], cursor: [1, 2] },
    why: WHY[6],
  },
  {
    row: 'Normal: "ayw"byw"bP on prose 0:4',
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["the quick quick brown fox", "jumps over the lazy dog", "third line here"],
      cursor: [0, 10],
    },
    why: WHY[7],
  },
  {
    row: "Normal: }} on para 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["one", "two", "", "three", "four"], cursor: [4, 0] },
    why: WHY[8],
  },
  {
    row: "Normal: <C-a>u on num 0:0",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["x 5 y"], cursor: [0, 2] },
    why: WHY[9],
  },
  {
    row: "Normal: == on indent 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["  if x:", "    y = 1", "  end"], cursor: [1, 4] },
    why: WHY[6],
  },
  {
    row: "Normal: 2} on para 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["one", "two", "", "three", "four"], cursor: [4, 0] },
    why: WHY[8],
  },
  {
    row: "Normal: 2dd on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY[10],
  },
  {
    row: "Normal: 2di( on code 0:6",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["call() end"], cursor: [0, 5] },
    why: WHY[11],
  },
  {
    row: "Normal: citZ<Esc> on tag 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["<a>lZink</a> text"], cursor: [0, 4] },
    why: WHY[11],
  },
  {
    row: "Normal: d; on line 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the uick brown fox jumps"], cursor: [0, 4] },
    why: WHY[8],
  },
  {
    row: "Normal: d/]<CR> on code 0:4",
    kinds: ["contenteditable"],
    got: {
      text: ["call(foo, bar[1], {x: 'y'}) end"],
      cursor: [-1, -1],
      errors: [
        "Invalid regular expression: /]/gimu: Lone quantifier brackets",
        "Invalid regular expression: /]/gimu: Lone quantifier brackets",
        "Invalid regular expression: /]/gimu: Lone quantifier brackets",
      ],
    },
    why: WHY[12],
  },
  {
    row: "Normal: d/]<CR> on code 0:4",
    kinds: ["input", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["call(foo, bar[1], {x: 'y'}) end"],
      cursor: [0, 4],
      errors: [
        "Invalid regular expression: /]/gimu: Lone quantifier brackets",
        "Invalid regular expression: /]/gimu: Lone quantifier brackets",
        "Invalid regular expression: /]/gimu: Lone quantifier brackets",
      ],
    },
    why: WHY[12],
  },
  {
    row: "Normal: d2i( on code 0:6",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["call() end"], cursor: [0, 5] },
    why: WHY[11],
  },
  {
    row: "Normal: da' on code 0:23",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["call(foo, bar[1], {x: }) end"], cursor: [0, 22] },
    why: WHY[11],
  },
  {
    row: 'Normal: da" on quote 0:1',
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["say  now"], cursor: [0, 4] },
    why: WHY[11],
  },
  {
    row: 'Normal: da" on quote 0:7',
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["say  now"], cursor: [0, 4] },
    why: WHY[11],
  },
  {
    row: "Normal: dat on tag 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["<a>link</a> text"], cursor: [0, 4] },
    why: WHY[11],
  },
  {
    row: "Normal: dG on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY[10],
  },
  {
    row: "Normal: dit on tag 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["<a>link</a> text"], cursor: [0, 4] },
    why: WHY[11],
  },
  {
    row: "Normal: dj on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY[10],
  },
  {
    row: "Normal: dvj on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [2, 6] },
    why: WHY[8],
  },
  {
    row: 'Normal: dw"-P on prose 0:4',
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 10] },
    why: WHY[7],
  },
  {
    row: "Normal: g_ on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 4] },
    why: WHY[8],
  },
  {
    row: "Normal: G<C-y> on prose 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [1, 0] },
    why: WHY[8],
  },
  {
    row: "Normal: J>>uu on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 18] },
    why: WHY[9],
  },
  {
    row: "Normal: k on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 0] },
    why: WHY[8],
  },
  {
    row: "Normal: maGy`aP on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: [
        "the quick brown fox",
        "jumps over the lazy dog",
        "quick brown fox",
        "jumps over the lazy dog",
        "third line here",
      ],
      cursor: [2, 0],
    },
    why: WHY[8],
  },
  {
    row: "Normal: ohi<Esc>u on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 18] },
    why: WHY[9],
  },
  {
    row: "Normal: qa0xjq2@a on prose 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["he quick brown fox", "umps over the lazy dog", "hird line here"], cursor: [2, 13] },
    why: WHY[8],
  },
  {
    row: "Normal: qaxjq@a@@ on prose 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["he quick brown fox", "umps over the lazy dog", "hird line here"], cursor: [2, 13] },
    why: WHY[8],
  },
  {
    row: "Normal: r<CR> on line 0:4",
    kinds: ["input"],
    got: { text: ["the uick brown fox jumps"], cursor: [0, 4] },
    why: WHY[1],
  },
  {
    row: "Normal: xxU on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the ick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 4] },
    why: WHY[9],
  },
  {
    row: "Normal: y/fox<CR>P on line 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown quick brown fox jumps"], cursor: [0, 16] },
    why: WHY[7],
  },
  {
    row: "Normal: y%P on code 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["call(foo, bar[1], {x: 'y'})(foo, bar[1], {x: 'y'}) end"], cursor: [0, 27] },
    why: WHY[7],
  },
  {
    row: "Normal: y$P on line 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox jumpsquick brown fox jumps"], cursor: [0, 25] },
    why: WHY[7],
  },
  {
    row: "Normal: yeP on line 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quickquick brown fox jumps"], cursor: [0, 9] },
    why: WHY[7],
  },
  {
    row: 'Normal: yi"P on quote 0:7',
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ['say "hihi there there" now'], cursor: [0, 15] },
    why: WHY[7],
  },
  {
    row: "Normal: yi(P on code 0:6",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["call(ffoo, bar[1], {x: 'y'}oo, bar[1], {x: 'y'}) end"], cursor: [0, 27] },
    why: WHY[7],
  },
  {
    row: "Normal: yipP on para 1:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["one", "one", "two", "two", "", "three", "four"], cursor: [1, 0] },
    why: WHY[7],
  },
  {
    row: 'Normal: yiw"_diwP on prose 0:4',
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 9] },
    why: WHY[7],
  },
  {
    row: "Normal: yiwP on line 0:5",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the qquickuick brown fox jumps"], cursor: [0, 10] },
    why: WHY[7],
  },
  {
    row: 'Normal: yiwwdiw"0P on prose 0:4',
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick quick fox", "jumps over the lazy dog", "third line here"], cursor: [0, 15] },
    why: WHY[7],
  },
  {
    row: "Normal: yw`] on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 4] },
    why: WHY[7],
  },
  {
    row: "Normal: ywP on line 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick quick brown fox jumps"], cursor: [0, 10] },
    why: WHY[7],
  },
  {
    row: 'Replace: "ayiwR<C-r>a<Esc> on prose 0:4',
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quickquick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 8] },
    why: WHY[13],
  },
  {
    row: "Replace: 2Rab<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the abbck brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 6] },
    why: WHY[13],
  },
  {
    row: "Replace: R<C-o>wZ<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick Zbrown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 10] },
    why: WHY[13],
  },
  {
    row: "Replace: Rab<BS><BS><BS><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the abick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 2] },
    why: WHY[13],
  },
  {
    row: "Replace: Rab<BS><BS><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the abick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 3] },
    why: WHY[13],
  },
  {
    row: "Replace: Rab<BS><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the abick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 4] },
    why: WHY[13],
  },
  {
    row: "Replace: Rab<CR>c<Esc> on prose 0:4",
    kinds: ["contenteditable"],
    got: { text: ["the abcck brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 6] },
    why: WHY[16],
  },
  {
    row: "Replace: Rab<C-u><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["ick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 0] },
    why: WHY[13],
  },
  {
    row: "Replace: Rab<C-w><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the ick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 3] },
    why: WHY[13],
  },
  {
    row: "Replace: Rab<Esc>j. on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the abick brown fox", "jumpsbover the lazy dog", "third line here"], cursor: [1, 5] },
    why: WHY[13],
  },
  {
    row: "Visual block: <C-v>j> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["the     quick brown fox", "jump    s over the lazy dog", "third line here"],
      cursor: [0, 4],
    },
    why: WHY[14],
  },
  {
    row: "Visual block: <C-v>j$A;<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox;", "jumps over the lazy dog;", "third line here"], cursor: [0, 19] },
    why: WHY[14],
  },
  {
    row: "Visual block: <C-v>j$d on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the ", "jump", "third line here"], cursor: [0, 4] },
    why: WHY[14],
  },
  {
    row: "Visual block: <C-v>jAab<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the qabuick brown fox", "jumpsab over the lazy dog", "third line here"], cursor: [0, 6] },
    why: WHY[14],
  },
  {
    row: "Visual block: <C-v>jC!<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the q!", "jumps!", "third line here"], cursor: [0, 5] },
    why: WHY[14],
  },
  {
    row: "Visual block: <C-v>jD on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the q", "jumps", "third line here"], cursor: [0, 5] },
    why: WHY[14],
  },
  {
    row: "Visual block: <C-v>jIab<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the abquick brown fox", "jumpabs over the lazy dog", "third line here"], cursor: [0, 5] },
    why: WHY[14],
  },
  {
    row: "Visual block: <C-v>jIab<Esc>j. on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["the abquick brown fox", "jumpaabbs over the lazy dog", "thirdab line here"],
      cursor: [1, 5],
    },
    why: WHY[14],
  },
  {
    row: "Visual block: <C-v>jJ on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [1, 0] },
    why: WHY[14],
  },
  {
    row: "Visual block: <C-v>jj<C-a> on nums 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["5", "10", "0"], cursor: [2, 0], mode: "VISUAL BLOCK" },
    why: WHY[15],
  },
  {
    row: "Visual block: <C-v>jj$A!<Esc> on prose 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox!", "jumps over the lazy dog!", "third line here!"], cursor: [0, 19] },
    why: WHY[14],
  },
  {
    row: "Visual block: <C-v>jj3<C-x> on nums 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["5", "10", "-4"], cursor: [2, 1], mode: "VISUAL BLOCK" },
    why: WHY[15],
  },
  {
    row: "Visual block: <C-v>jjg<C-a> on nums 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["5", "10", "-1"], cursor: [2, 0], mode: "VISUAL BLOCK" },
    why: WHY[15],
  },
  {
    row: "Visual block: <C-v>jjIx <Esc> on prose 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["x the quick brown fox", "x jumps over the lazy dog", "x third line here"],
      cursor: [0, 1],
    },
    why: WHY[14],
  },
  {
    row: "Visual line: V~ on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "JUMPS OVER THE LAZY DOG", "third line here"], cursor: [1, 6] },
    why: WHY[14],
  },
  {
    row: "Visual line: VC!<Esc> on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "!third line here"], cursor: [1, 0] },
    why: WHY[14],
  },
  {
    row: "Visual line: VGd on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY[10],
  },
  {
    row: "Visual line: VJ on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [1, 0] },
    why: WHY[14],
  },
  {
    row: "Visual line: Vjd on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY[10],
  },
  {
    row: "Visual line: VjD on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY[10],
  },
  {
    row: "Visual line: Vjj= on indent 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["if x:", "    y = 1", "  end"], cursor: [0, 0] },
    why: WHY[6],
  },
  {
    row: "Visual line: Vjx on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY[10],
  },
  {
    row: "Visual line: VjX on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY[10],
  },
  {
    row: "Visual line: VS!<Esc> on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [1, 6] },
    why: WHY[14],
  },
  {
    row: "Visual line: Vu on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [1, 6] },
    why: WHY[14],
  },
  {
    row: "Visual line: VU on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "JUMPS OVER THE LAZY DOG", "third line here"], cursor: [1, 6] },
    why: WHY[14],
  },
  {
    row: "Visual: v<C-a> on prose 0:4",
    kinds: ["contenteditable", "textarea"],
    got: {
      text: ["the quick brown fox", "jumps over the lazy dog", "third line here"],
      cursor: [0, 4],
      mode: "VISUAL",
    },
    why: WHY[15],
  },
  {
    row: "Visual: v<C-a> on prose 0:4",
    kinds: ["monaco", "monaco edit-context"],
    got: {
      text: ["the quick brown fox", "jumps over the lazy dog", "third line here"],
      cursor: [0, 5],
      mode: "VISUAL",
    },
    why: WHY[15],
  },
  {
    row: "Visual: v$d on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the ", "jumps over the lazy dog", "third line here"], cursor: [0, 4] },
    why: WHY[14],
  },
  {
    row: 'Visual: va"d on quote 0:7',
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["say  now"], cursor: [0, 4] },
    why: WHY[11],
  },
  {
    row: "Visual: veC!<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["!jumps over the lazy dog", "third line here"], cursor: [0, 0] },
    why: WHY[14],
  },
  {
    row: "Visual: veyP on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quickquick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 9] },
    why: WHY[7],
  },
  {
    row: "Visual: vj<C-a> on nums 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["5", "11", "-1"], cursor: [1, 1], mode: "VISUAL" },
    why: WHY[15],
  },
  {
    row: "Visual: vjj<C-x> on nums 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["5", "10", "-2"], cursor: [2, 1], mode: "VISUAL" },
    why: WHY[15],
  },
  {
    row: "Visual: vjjg<C-a> on nums 0:0",
    kinds: ["contenteditable", "textarea"],
    got: { text: ["5", "10", "-1"], cursor: [0, 0], mode: "VISUAL" },
    why: WHY[15],
  },
  {
    row: "Visual: vjjg<C-a> on nums 0:0",
    kinds: ["monaco", "monaco edit-context"],
    got: { text: ["5", "10", "-1"], cursor: [2, 0], mode: "VISUAL" },
    why: WHY[15],
  },
  {
    row: "Visual: vkd on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["uick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 0] },
    why: WHY[8],
  },
];
