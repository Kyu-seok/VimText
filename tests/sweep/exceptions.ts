// The sweep's known differences from Neovim (tests/e2e/sweep.spec.ts): each a
// row, the Field kinds it holds on, VimText's exact result there, and whose the
// difference is. The sweep expects that result where an exception names the
// row and kind, and Neovim's everywhere else, so a difference that changes, or
// goes away, fails the sweep until this table says so. The sweep also runs
// each row on the engine alone (tests/fixtures/codemirror.ts), the gate's
// smoke rows included, and fails where an owner is wrong: the engine's
// difference is the engine alone's result, and VimText's is not.
import type { SweepResult } from "./oracle";

/** A Field kind the sweep drives (tests/e2e/sweep.spec.ts). */
export type SweepKind = "textarea" | "input" | "contenteditable" | "monaco" | "monaco edit-context";

/**
 * Whose a difference is (CODING_STANDARDS rule 3): the engine's
 * (`@replit/codemirror-vim`, fixed upstream), VimText's (the bridge), a key
 * the Field or the browser takes before VimText sees it, or a decision in
 * DESIGN.md.
 */
type Owner = "engine" | "VimText" | "page" | "design";

export interface Verdict {
  owner: Owner;
  /** The GitHub issue that tracks it; a design decision names its DESIGN.md section in `reason`. */
  issue?: number;
  reason: string;
}

export type SweepException = {
  /** The row's name (tests/sweep/cases.ts). */
  row: string;
  kinds: readonly SweepKind[];
  why: Verdict;
} & (
  | {
      /** VimText's result on those kinds. */
      got: SweepResult;
      race?: never;
    }
  | {
      /**
       * A race the issue names (a key typed while a write settles): each run
       * gives one of these results, "nvim" for Neovim's. Only for a VimText
       * issue that is the race.
       */
      race: readonly ("nvim" | SweepResult)[];
      why: Verdict & { owner: "VimText"; issue: number };
    }
);

const OWNER: Record<Owner, string> = {
  engine: "Engine",
  VimText: "VimText",
  page: "A key the Field takes",
  design: "",
};

/** A verdict as one line: "Engine, #131: the cursor after a yank". */
export function verdictText(v: Verdict): string {
  const lead = [OWNER[v.owner], v.issue ? `#${v.issue}` : ""].filter(Boolean).join(", ");
  return lead ? `${lead}: ${v.reason}` : v.reason;
}

/** The verdicts, one per issue or decision. */
const WHY = {
  insertCtrlW: {
    owner: "engine",
    issue: 133,
    reason: "Insert-mode Ctrl-W and Ctrl-U delete past the start of the Insert; a count with O and Ctrl-O",
  },
  singleLine: {
    owner: "design",
    reason: 'A Single-line Field holds no line break (DESIGN.md "Single-line Fields"): it is stripped',
  },
  monacoTyping: {
    owner: "design",
    reason:
      'Insert typing is the Field\'s own (DESIGN.md "Ownership of text, by Mode"): Monaco closes the brace and indents',
  },
  nativeEnter: {
    owner: "design",
    reason:
      "Insert typing is the Field's own (DESIGN.md \"Ownership of text, by Mode\"): a textarea's or contenteditable's Enter keeps no indent, where the oracle's autoindent, the engine's for o and O, keeps it",
  },
  arrowRace: {
    owner: "VimText",
    issue: 142,
    reason: "contenteditable: an arrow key typed while VimText's write settles goes to the stale caret",
  },
  ctrlTD: {
    owner: "page",
    issue: 141,
    reason: "Insert-mode Ctrl-T and Ctrl-D reach the Field instead of indenting",
  },
  ctrlC: {
    owner: "design",
    reason:
      'Ctrl-c is never forwarded to the engine, as it copies on Windows (docs/engine-seams.md "Key names"): Insert goes on',
  },
  indent: { owner: "engine", issue: 139, reason: "= and O indent with no language, and >> by two spaces" },
  yankCursor: { owner: "engine", issue: 131, reason: "the cursor after a yank, and after a characterwise P" },
  motions: {
    owner: "engine",
    issue: 137,
    reason:
      "k and j at the text's edges, } at the end, g_, d; with no f, dv, an exclusive motion ending in column 0, Ctrl-Y",
  },
  undoCursor: { owner: "engine", issue: 138, reason: "U, and where u leaves the cursor" },
  linewiseDelete: {
    owner: "engine",
    issue: 130,
    reason: "a linewise delete that reaches the last line leaves the line break above it",
  },
  textObjects: {
    owner: "engine",
    issue: 134,
    reason: "text objects a\" and a' leave the white space, a count on i( and the tag objects it, at",
  },
  searchBracket: { owner: "engine", issue: 140, reason: "a search for ] throws" },
  replace: {
    owner: "engine",
    issue: 132,
    reason: "Replace mode's Backspace, Ctrl-W, Ctrl-U, Ctrl-R, Ctrl-O, a count and .",
  },
  visualOps: {
    owner: "engine",
    issue: 135,
    reason: "Visual-mode J, C, S, ~ u U and $, and the cursor after Visual-block commands",
  },
  visualIncrement: { owner: "engine", issue: 136, reason: "Ctrl-A and Ctrl-X in Visual mode, and g Ctrl-A" },
  searchCaret: {
    owner: "VimText",
    issue: 146,
    reason: "contenteditable: the caret is gone from the host after a search that throws (the throw is #140)",
  },
  undoAfterOpen: {
    owner: "VimText",
    issue: 147,
    reason:
      "u after o and typing takes back the Insert joined to o, and leaves the cursor where o moved it, the line's end",
  },
  visualGCtrlA: {
    owner: "VimText",
    issue: 148,
    reason:
      "g Ctrl-A, which the engine does not bind (#136), leaves VimText in Visual, where the engine alone ends in Normal",
  },
  replaceEnterRace: {
    owner: "VimText",
    issue: 143,
    reason:
      "on a contenteditable Field an Enter in Replace mode is lost while the write before it settles; #73 left it the page's key",
  },
} as const satisfies Record<string, Verdict>;

export const sweepExceptions: readonly SweepException[] = [
  {
    row: "Insert: 2Ohi<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["hi", "hi", "the quick brown fox", "jumps over the lazy dog", "third line here"],
      cursor: [0, 1],
    },
    why: WHY.insertCtrlW,
  },
  {
    row: "Insert: 3ihi<C-o>x<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the hihihiuick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 9] },
    why: WHY.insertCtrlW,
  },
  {
    row: "Insert: A {<CR>}<Esc> on line 0:0",
    kinds: ["input"],
    got: { text: ["the quick brown fox jumps {}"], cursor: [0, 27] },
    why: WHY.singleLine,
  },
  {
    row: "Insert: A {<CR>}<Esc> on line 0:0",
    kinds: ["monaco"],
    got: { text: ["the quick brown fox jumps {", "  }", "}"], cursor: [1, 2] },
    why: WHY.monacoTyping,
  },
  {
    row: "Insert: A {<CR>}<Esc> on line 0:0",
    kinds: ["monaco edit-context"],
    got: { text: ["the quick brown fox jumps {", "    }", "}"], cursor: [1, 4] },
    why: WHY.monacoTyping,
  },
  {
    row: "Insert: A<CR>x<Esc> on indent 1:4",
    kinds: ["contenteditable", "textarea"],
    got: { text: ["  if x:", "    y = 1", "x", "  end"], cursor: [2, 0] },
    why: WHY.nativeEnter,
  },
  {
    row: "Insert: ahi <C-w><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the uick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 3] },
    why: WHY.insertCtrlW,
  },
  {
    row: "Insert: Ahi<C-u><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["", "jumps over the lazy dog", "third line here"], cursor: [0, 0] },
    why: WHY.insertCtrlW,
  },
  {
    row: "Insert: ahi<Left>X<Esc> on prose 0:4",
    kinds: ["contenteditable"],
    race: [
      "nvim",
      { text: ["the qhiXuick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 7] },
    ],
    why: WHY.arrowRace,
  },
  {
    row: "Insert: i<C-d><Esc> on indent 1:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["  if x:", "     = 1", "  end"], cursor: [1, 3] },
    why: WHY.ctrlTD,
  },
  {
    row: "Insert: i<C-d><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the uick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 3] },
    why: WHY.ctrlTD,
  },
  {
    row: "Insert: i<C-t><Esc> on indent 1:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["  if x:", "   y  = 1", "  end"], cursor: [1, 4] },
    why: WHY.ctrlTD,
  },
  {
    row: "Insert: i<C-t><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["theq uick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 4] },
    why: WHY.ctrlTD,
  },
  {
    row: "Insert: ihi<C-c> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["the hiquick brown fox", "jumps over the lazy dog", "third line here"],
      cursor: [0, 6],
      mode: "INSERT",
    },
    why: WHY.ctrlC,
  },
  {
    row: "Insert: ihi<Down>X<Esc> on prose 0:4",
    kinds: ["contenteditable"],
    race: [
      "nvim",
      { text: ["the hiXquick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 6] },
    ],
    why: WHY.arrowRace,
  },
  {
    row: "Insert: Ox<Esc> on indent 1:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["  if x:", "  x", "    y = 1", "  end"], cursor: [1, 2] },
    why: WHY.indent,
  },
  {
    row: 'Normal: "ayw"byw"bP on prose 0:4',
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["the quick quick brown fox", "jumps over the lazy dog", "third line here"],
      cursor: [0, 10],
    },
    why: WHY.yankCursor,
  },
  {
    row: "Normal: }} on para 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["one", "two", "", "three", "four"], cursor: [4, 0] },
    why: WHY.motions,
  },
  {
    row: "Normal: <C-a>u on num 0:0",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["x 5 y"], cursor: [0, 2] },
    why: WHY.undoCursor,
  },
  {
    row: "Normal: == on indent 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["  if x:", "    y = 1", "  end"], cursor: [1, 4] },
    why: WHY.indent,
  },
  {
    row: "Normal: 2} on para 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["one", "two", "", "three", "four"], cursor: [4, 0] },
    why: WHY.motions,
  },
  {
    row: "Normal: 2dd on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY.linewiseDelete,
  },
  {
    row: "Normal: 2di( on code 0:6",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["call() end"], cursor: [0, 5] },
    why: WHY.textObjects,
  },
  {
    row: "Normal: citZ<Esc> on tag 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["<a>lZink</a> text"], cursor: [0, 4] },
    why: WHY.textObjects,
  },
  {
    row: "Normal: d; on line 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the uick brown fox jumps"], cursor: [0, 4] },
    why: WHY.motions,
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
    why: WHY.searchCaret,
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
    why: WHY.searchBracket,
  },
  {
    row: "Normal: d2i( on code 0:6",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["call() end"], cursor: [0, 5] },
    why: WHY.textObjects,
  },
  {
    row: "Normal: da' on code 0:23",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["call(foo, bar[1], {x: }) end"], cursor: [0, 22] },
    why: WHY.textObjects,
  },
  {
    row: 'Normal: da" on quote 0:1',
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["say  now"], cursor: [0, 4] },
    why: WHY.textObjects,
  },
  {
    row: 'Normal: da" on quote 0:7',
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["say  now"], cursor: [0, 4] },
    why: WHY.textObjects,
  },
  {
    row: "Normal: dat on tag 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["<a>link</a> text"], cursor: [0, 4] },
    why: WHY.textObjects,
  },
  {
    row: "Normal: dG on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY.linewiseDelete,
  },
  {
    row: "Normal: dit on tag 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["<a>link</a> text"], cursor: [0, 4] },
    why: WHY.textObjects,
  },
  {
    row: "Normal: dj on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY.linewiseDelete,
  },
  {
    row: "Normal: dvj on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [2, 6] },
    why: WHY.motions,
  },
  {
    row: 'Normal: dw"-P on prose 0:4',
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 10] },
    why: WHY.yankCursor,
  },
  {
    row: "Normal: g_ on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 4] },
    why: WHY.motions,
  },
  {
    row: "Normal: G<C-y> on prose 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [1, 0] },
    why: WHY.motions,
  },
  {
    row: "Normal: J>>uu on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 18] },
    why: WHY.undoCursor,
  },
  {
    row: "Normal: k on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 0] },
    why: WHY.motions,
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
    why: WHY.motions,
  },
  {
    row: "Normal: ohi<Esc>u on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 18] },
    why: WHY.undoAfterOpen,
  },
  {
    row: "Normal: qa0xjq2@a on prose 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["he quick brown fox", "umps over the lazy dog", "hird line here"], cursor: [2, 13] },
    why: WHY.motions,
  },
  {
    row: "Normal: qaxjq@a@@ on prose 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["he quick brown fox", "umps over the lazy dog", "hird line here"], cursor: [2, 13] },
    why: WHY.motions,
  },
  {
    row: "Normal: r<CR> on line 0:4",
    kinds: ["input"],
    got: { text: ["the uick brown fox jumps"], cursor: [0, 4] },
    why: WHY.singleLine,
  },
  {
    row: "Normal: xxU on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the ick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 4] },
    why: WHY.undoCursor,
  },
  {
    row: "Normal: y/fox<CR>P on line 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown quick brown fox jumps"], cursor: [0, 16] },
    why: WHY.yankCursor,
  },
  {
    row: "Normal: y%P on code 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["call(foo, bar[1], {x: 'y'})(foo, bar[1], {x: 'y'}) end"], cursor: [0, 27] },
    why: WHY.yankCursor,
  },
  {
    row: "Normal: y$P on line 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox jumpsquick brown fox jumps"], cursor: [0, 25] },
    why: WHY.yankCursor,
  },
  {
    row: "Normal: yeP on line 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quickquick brown fox jumps"], cursor: [0, 9] },
    why: WHY.yankCursor,
  },
  {
    row: 'Normal: yi"P on quote 0:7',
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ['say "hihi there there" now'], cursor: [0, 15] },
    why: WHY.yankCursor,
  },
  {
    row: "Normal: yi(P on code 0:6",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["call(ffoo, bar[1], {x: 'y'}oo, bar[1], {x: 'y'}) end"], cursor: [0, 27] },
    why: WHY.yankCursor,
  },
  {
    row: "Normal: yipP on para 1:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["one", "one", "two", "two", "", "three", "four"], cursor: [1, 0] },
    why: WHY.yankCursor,
  },
  {
    row: 'Normal: yiw"_diwP on prose 0:4',
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 9] },
    why: WHY.yankCursor,
  },
  {
    row: "Normal: yiwP on line 0:5",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the qquickuick brown fox jumps"], cursor: [0, 10] },
    why: WHY.yankCursor,
  },
  {
    row: 'Normal: yiwwdiw"0P on prose 0:4',
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick quick fox", "jumps over the lazy dog", "third line here"], cursor: [0, 15] },
    why: WHY.yankCursor,
  },
  {
    row: "Normal: yw`] on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 4] },
    why: WHY.yankCursor,
  },
  {
    row: "Normal: ywP on line 0:4",
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick quick brown fox jumps"], cursor: [0, 10] },
    why: WHY.yankCursor,
  },
  {
    row: 'Replace: "ayiwR<C-r>a<Esc> on prose 0:4',
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quickquick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 8] },
    why: WHY.replace,
  },
  {
    row: "Replace: 2Rab<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the abbck brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 6] },
    why: WHY.replace,
  },
  {
    row: "Replace: R<C-o>wZ<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick Zbrown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 10] },
    why: WHY.replace,
  },
  {
    row: "Replace: Rab<BS><BS><BS><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the abick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 2] },
    why: WHY.replace,
  },
  {
    row: "Replace: Rab<BS><BS><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the abick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 3] },
    why: WHY.replace,
  },
  {
    row: "Replace: Rab<BS><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the abick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 4] },
    why: WHY.replace,
  },
  {
    row: "Replace: Rab<CR>c<Esc> on prose 0:4",
    kinds: ["contenteditable"],
    race: [
      "nvim",
      { text: ["the abcck brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 6] },
    ],
    why: WHY.replaceEnterRace,
  },
  {
    row: "Replace: Rab<C-u><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["ick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 0] },
    why: WHY.replace,
  },
  {
    row: "Replace: Rab<C-w><Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the ick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 3] },
    why: WHY.replace,
  },
  {
    row: "Replace: Rab<Esc>j. on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the abick brown fox", "jumpsbover the lazy dog", "third line here"], cursor: [1, 5] },
    why: WHY.replace,
  },
  {
    row: "Visual block: <C-v>j> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["the     quick brown fox", "jump    s over the lazy dog", "third line here"],
      cursor: [0, 4],
    },
    why: WHY.visualOps,
  },
  {
    row: "Visual block: <C-v>j$A;<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox;", "jumps over the lazy dog;", "third line here"], cursor: [0, 19] },
    why: WHY.visualOps,
  },
  {
    row: "Visual block: <C-v>j$d on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the ", "jump", "third line here"], cursor: [0, 4] },
    why: WHY.visualOps,
  },
  {
    row: "Visual block: <C-v>jAab<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the qabuick brown fox", "jumpsab over the lazy dog", "third line here"], cursor: [0, 6] },
    why: WHY.visualOps,
  },
  {
    row: "Visual block: <C-v>jC!<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the q!", "jumps!", "third line here"], cursor: [0, 5] },
    why: WHY.visualOps,
  },
  {
    row: "Visual block: <C-v>jD on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the q", "jumps", "third line here"], cursor: [0, 5] },
    why: WHY.visualOps,
  },
  {
    row: "Visual block: <C-v>jIab<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the abquick brown fox", "jumpabs over the lazy dog", "third line here"], cursor: [0, 5] },
    why: WHY.visualOps,
  },
  {
    row: "Visual block: <C-v>jIab<Esc>j. on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["the abquick brown fox", "jumpaabbs over the lazy dog", "thirdab line here"],
      cursor: [1, 5],
    },
    why: WHY.visualOps,
  },
  {
    row: "Visual block: <C-v>jJ on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [1, 0] },
    why: WHY.visualOps,
  },
  {
    row: "Visual block: <C-v>jj<C-a> on nums 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["5", "10", "0"], cursor: [2, 0], mode: "VISUAL BLOCK" },
    why: WHY.visualIncrement,
  },
  {
    row: "Visual block: <C-v>jj$A!<Esc> on prose 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox!", "jumps over the lazy dog!", "third line here!"], cursor: [0, 19] },
    why: WHY.visualOps,
  },
  {
    row: "Visual block: <C-v>jj3<C-x> on nums 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["5", "10", "-4"], cursor: [2, 1], mode: "VISUAL BLOCK" },
    why: WHY.visualIncrement,
  },
  {
    row: "Visual block: <C-v>jjg<C-a> on nums 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["5", "10", "-1"], cursor: [2, 0], mode: "VISUAL BLOCK" },
    why: WHY.visualGCtrlA,
  },
  {
    row: "Visual block: <C-v>jjIx <Esc> on prose 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["x the quick brown fox", "x jumps over the lazy dog", "x third line here"],
      cursor: [0, 1],
    },
    why: WHY.visualOps,
  },
  {
    row: "Visual line: V~ on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "JUMPS OVER THE LAZY DOG", "third line here"], cursor: [1, 6] },
    why: WHY.visualOps,
  },
  {
    row: "Visual line: VC!<Esc> on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "!third line here"], cursor: [1, 0] },
    why: WHY.visualOps,
  },
  {
    row: "Visual line: VGd on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY.linewiseDelete,
  },
  {
    row: "Visual line: VJ on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [1, 0] },
    why: WHY.visualOps,
  },
  {
    row: "Visual line: Vjd on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY.linewiseDelete,
  },
  {
    row: "Visual line: VjD on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY.linewiseDelete,
  },
  {
    row: "Visual line: Vjj= on indent 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["if x:", "    y = 1", "  end"], cursor: [0, 0] },
    why: WHY.indent,
  },
  {
    row: "Visual line: Vjx on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY.linewiseDelete,
  },
  {
    row: "Visual line: VjX on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", ""], cursor: [1, 0] },
    why: WHY.linewiseDelete,
  },
  {
    row: "Visual line: VS!<Esc> on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [1, 6] },
    why: WHY.visualOps,
  },
  {
    row: "Visual line: Vu on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "jumps over the lazy dog", "third line here"], cursor: [1, 6] },
    why: WHY.visualOps,
  },
  {
    row: "Visual line: VU on prose 1:6",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quick brown fox", "JUMPS OVER THE LAZY DOG", "third line here"], cursor: [1, 6] },
    why: WHY.visualOps,
  },
  {
    row: "Visual: v<C-a> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: {
      text: ["the quick brown fox", "jumps over the lazy dog", "third line here"],
      cursor: [0, 5],
      mode: "VISUAL",
    },
    why: WHY.visualIncrement,
  },
  {
    row: "Visual: v$d on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the ", "jumps over the lazy dog", "third line here"], cursor: [0, 4] },
    why: WHY.visualOps,
  },
  {
    row: 'Visual: va"d on quote 0:7',
    kinds: ["contenteditable", "input", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["say  now"], cursor: [0, 4] },
    why: WHY.textObjects,
  },
  {
    row: "Visual: veC!<Esc> on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["!jumps over the lazy dog", "third line here"], cursor: [0, 0] },
    why: WHY.visualOps,
  },
  {
    row: "Visual: veyP on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["the quickquick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 9] },
    why: WHY.yankCursor,
  },
  {
    row: "Visual: vj<C-a> on nums 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["5", "11", "-1"], cursor: [1, 1], mode: "VISUAL" },
    why: WHY.visualIncrement,
  },
  {
    row: "Visual: vjj<C-x> on nums 0:0",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["5", "10", "-2"], cursor: [2, 1], mode: "VISUAL" },
    why: WHY.visualIncrement,
  },
  {
    row: "Visual: vjjg<C-a> on nums 0:0",
    kinds: ["contenteditable", "textarea"],
    got: { text: ["5", "10", "-1"], cursor: [0, 0], mode: "VISUAL" },
    why: WHY.visualGCtrlA,
  },
  {
    row: "Visual: vjjg<C-a> on nums 0:0",
    kinds: ["monaco", "monaco edit-context"],
    got: { text: ["5", "10", "-1"], cursor: [2, 0], mode: "VISUAL" },
    why: WHY.visualGCtrlA,
  },
  {
    row: "Visual: vkd on prose 0:4",
    kinds: ["contenteditable", "monaco", "monaco edit-context", "textarea"],
    got: { text: ["uick brown fox", "jumps over the lazy dog", "third line here"], cursor: [0, 0] },
    why: WHY.motions,
  },
];
