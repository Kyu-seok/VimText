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
 * Where `nvim -u NONE` differs from Vim's own defaults, which are the baseline
 * (DESIGN.md "Positioning": "Baseline = Vim as documented in `:help`"), the
 * oracle sets Vim's, and where the engine has a fixed setting Vim lets one
 * change, the oracle sets the engine's. Each with the reason; nothing else is set.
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
    option: "shiftwidth=2 expandtab",
    why: "The engine indents by CodeMirror's indentUnit, two spaces, and has no :set shiftwidth; with Vim's tab every >> row would differ by the tab alone and hide whether its count, range and cursor are right.",
  },
] as const;
