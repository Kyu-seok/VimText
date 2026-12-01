// The shape of tests/sweep/oracle.json, which tools/sweep-oracle.ts writes and
// tests/e2e/sweep.spec.ts reads, and the options the oracle runs Neovim with.

/** A text and a cursor (line, column, both from 0): what a row leaves. */
export interface SweepResult {
  text: string[];
  cursor: [number, number];
  /** The Mode the Status Line shows, when it is not Normal: the oracle always ends in Normal. */
  mode?: string;
  /** The errors the page reported while the row ran. */
  errors?: string[];
}

export interface Oracle {
  /** `nvim --version`'s first line. */
  nvim: string;
  /** The `:set` line run before each row. */
  set: string;
  /** By row name: the row's input as it was when the oracle ran, and Neovim's result. */
  cases: Record<
    string,
    { text: readonly string[]; cursor: readonly [number, number]; keys: string; result: SweepResult }
  >;
}

/**
 * The options the oracle sets on `nvim -u NONE`, each with the reason; every
 * other option keeps Neovim's default. The baseline is Vim's own defaults
 * (DESIGN.md "Positioning": "Baseline = Vim as documented in `:help`"), so
 * where Neovim's differs and a row could show it, the oracle sets Vim's; where
 * the engine or the Field has a fixed setting that Vim lets one change, it sets
 * that one, Vim's default or not, so the rows test what the engine can do.
 * Vim 9.0's defaults against Neovim 0.10's, as `vim -u NONE -N` and
 * `nvim -u NONE` print them: autoindent off and on, backspace empty and
 * "indent,eol,start", formatoptions "tcq" and "tcqj", joinspaces on and off,
 * startofline on and off, nrformats with and without octal.
 */
export const ORACLE_OPTIONS = [
  {
    option: "startofline",
    why: "Vim's default; Neovim's is off. gg, G, dd and >> put the cursor on the first non-blank in Vim.",
  },
  {
    option: "nrformats=bin,octal,hex",
    why: "Vim's default; Neovim's leaves out octal, so Ctrl-A on 007 gives 008 there and 010 in Vim.",
  },
  {
    option: "formatoptions=tcq",
    why: "Vim's default; Neovim's adds j, which makes J remove a comment leader (a line starting `# `, `// ` or `- `), and the engine's J never does.",
  },
  {
    option: "shiftwidth=2 expandtab",
    why: "The engine indents by CodeMirror's indentUnit, two spaces, and has no :set shiftwidth; with Vim's tab every >> row would differ by the tab alone and hide whether its count, range and cursor are right.",
  },
  {
    option: "autoindent",
    why: "The engine's: its o and O (and cc, S) keep the line's indent, and it has no :set noautoindent. Vim's default is off, Neovim's on. The Field's own Enter in Insert keeps no indent on a textarea or contenteditable, an exception the rows name.",
  },
  {
    option: "backspace=indent,eol,start",
    why: "The Field's: Insert typing is the Field's own (DESIGN.md \"Ownership of text, by Mode\"), and its Backspace deletes past the Insert's start, a line break and an indent. Vim's default is empty, Neovim's this.",
  },
  {
    option: "nojoinspaces",
    why: "The engine's: its J puts one space after a period, and it has no :set joinspaces. Vim's default is on, Neovim's off.",
  },
] as const;
