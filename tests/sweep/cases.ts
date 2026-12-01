// The key sweep's case table: one row per case, each run from the same text
// and cursor on every Field kind (tests/e2e/sweep.spec.ts) and in Neovim, the
// oracle (tools/sweep-oracle.ts writes tests/sweep/oracle.json). Every row ends
// in Normal mode, so a result is a text and a Normal-mode cursor.

/** The Mode a row exercises: the one `setup` enters, Normal when it is empty. */
export type SweepMode = "Normal" | "Visual" | "Visual line" | "Visual block" | "Insert" | "Replace";

export interface SweepCase {
  /** Unique: the mode, the keys, the text's name and the cursor. */
  name: string;
  mode: SweepMode;
  /** The keys that enter `mode` from Normal (`v`, `V`, `<C-v>`, `i`, `R`), "" for Normal. */
  setup: string;
  /** The keys under test, in Vim's notation (`<Esc>`, `<CR>`, `<BS>`, `<C-a>`, `<lt>`). */
  keys: string;
  text: readonly string[];
  /** The start cursor: line and column, both from 0. */
  cursor: readonly [number, number];
  /** Runs in the gate's `npm run check` too; the whole table runs under `npm run sweep`. */
  smoke: boolean;
}

/** The start texts, by name. A one-line text's rows also run on a Single-line Field. */
const TEXTS = {
  prose: ["the quick brown fox", "jumps over the lazy dog", "third line here"],
  line: ["the quick brown fox jumps"],
  code: ["call(foo, bar[1], {x: 'y'}) end"],
  quote: ['say "hi there" now'],
  tag: ["<a>link</a> text"],
  para: ["one", "two", "", "three", "four"],
  sentence: ["Hello there. How are you? Fine."],
  mixed: ["foo-bar baz_qux a.b.c"],
  title: ["Hello World"],
  indent: ["  if x:", "    y = 1", "  end"],
  num: ["x 5 y"],
  neg: ["x -3 y"],
  octal: ["a 007 b"],
  hex: ["0x0f"],
  wordnum: ["n9 and 10"],
  nums: ["5", "10", "-1"],
  version: ["v1.2.3"],
} as const satisfies Record<string, readonly string[]>;

type TextName = keyof typeof TEXTS;

/** The keys that enter each Mode from Normal; Insert's take a count before them (`3ihi<Esc>`). */
const ENTRY: Record<SweepMode, RegExp> = {
  Normal: /^/,
  Visual: /^v/,
  "Visual line": /^V/,
  "Visual block": /^<C-v>/,
  Insert: /^\d*(gi|gI|[iaIAoOcsSC])/,
  Replace: /^\d*R/,
};

const cases: SweepCase[] = [];

/**
 * Adds one row per item of `keys`, all from `text` at `line`:`col`. The keys
 * that enter the Mode lead the item (`ihi<Esc>`) and are split off as `setup`.
 * An item that starts with `!` marks its row smoke.
 */
function rows(mode: SweepMode, at: readonly [TextName, number, number], ...keys: string[]): void {
  const [textName, line, col] = at;
  for (const item of keys) {
    const smoke = item.startsWith("!");
    const all = smoke ? item.slice(1) : item;
    const setup = setupOf(mode, all);
    cases.push({
      name: `${mode}: ${all} on ${textName} ${line}:${col}`,
      mode,
      setup,
      keys: all.slice(setup.length),
      text: TEXTS[textName],
      cursor: [line, col],
      smoke,
    });
  }
}

/** The row's leading keys that enter its Mode; "" for a row that does something first (`yiwA <C-r>"<Esc>`). */
function setupOf(mode: SweepMode, keys: string): string {
  return ENTRY[mode].exec(keys)?.[0] ?? "";
}

// --- Normal: motions (the cursor moves, the text stays) ---
rows(
  "Normal",
  ["prose", 0, 4],
  "!h",
  "l",
  "!j",
  "k",
  "!w",
  "W",
  "b",
  "B",
  "!e",
  "E",
  "ge",
  "0",
  "^",
  "$",
  "g_",
);
rows("Normal", ["prose", 1, 6], "gg", "!G", "2G", "3w", "2j", "5l", "40l", "2$", "-", "+", "<CR>", "_", "5|");
rows("Normal", ["prose", 0, 0], "fo", "2fo", "to", "fo;", "fo;,", "tb;", "fz");
rows("Normal", ["prose", 0, 12], "Fq", "Tq", "Fu,");
rows("Normal", ["code", 0, 4], "!%", "f{%", "f]%");
rows("Normal", ["para", 0, 0], "}", "2}", "G{", "}}");
rows("Normal", ["sentence", 0, 0], ")", "2)", "$(");
rows("Normal", ["mixed", 0, 0], "w", "3w", "W", "e", "E", "$b", "$B", "$ge", "$gE");
rows("Normal", ["indent", 1, 8], "^", "0", "_", "j^", "k_");
rows("Normal", ["prose", 0, 0], "!/lazy<CR>", "/o<CR>n", "/o<CR>nN", "/zzz<CR>", "*", "#", "w*", "2*");
rows("Normal", ["prose", 2, 0], "?the<CR>", "?o<CR>n");

// --- Normal: operators with motions ---
rows(
  "Normal",
  ["line", 0, 4],
  "!dw",
  "d2w",
  "2dw",
  "2d2w",
  "de",
  "dE",
  "db",
  "!d$",
  "D",
  "d0",
  "d^",
  "dl",
  "dh",
  "!x",
  "X",
  "3x",
  "3X",
  "dfo",
  "dto",
  "dFt",
  "d;",
  "!cwfoo<Esc>",
  "cefoo<Esc>",
  "c$end<Esc>",
  "C!<Esc>",
  "ccnew<Esc>",
  "Snew<Esc>",
  "sZ<Esc>",
  "3sZ<Esc>",
  "ywP",
  "yw$p",
  "ylp",
  "yeP",
  "y$P",
  "xp",
  "!~",
  "3~",
  "g~w",
  "!gUw",
  "guw",
  "gUU",
  "guu",
  "g~~",
  "gUiw",
  "rX",
  "!3rX",
  "r<CR>",
  "d/fox<CR>",
  "c/fox<CR>Z<Esc>",
  "y/fox<CR>P",
);
rows(
  "Normal",
  ["prose", 1, 6],
  "!dd",
  "2dd",
  "dj",
  "dk",
  "dG",
  "dgg",
  "!yyp",
  "yyP",
  "ddp",
  "ddP",
  "yjP",
  "!J",
  "3J",
  "gJ",
  "kJ",
  "!>>",
  "2>>",
  ">j",
  ">>..",
  ">><<",
  "cjnew<Esc>",
  "d}",
  "y2yGp",
  "dvj",
);
rows("Normal", ["code", 0, 4], "d%", "y%P", "c%X<Esc>", "d/]<CR>");
rows("Normal", ["indent", 1, 6], ">>", "<<", "<<<<", "J", "dd", "cc!<Esc>", "S!<Esc>", "==");

// --- Normal: text objects ---
rows(
  "Normal",
  ["line", 0, 5],
  "!diw",
  "daw",
  "diW",
  "daW",
  "!ciwX<Esc>",
  "cawX<Esc>",
  "yiwP",
  "d2aw",
  "diw.",
);
rows("Normal", ["line", 0, 3], "diw", "daw");
rows("Normal", ["code", 0, 6], "!di(", "da(", "dib", "dab", "ci(X<Esc>", "yi(P", "di)", "2di(", "d2i(");
rows("Normal", ["code", 0, 14], "di[", "da[", "di]");
rows("Normal", ["code", 0, 19], "di{", "da{", "diB", "daB", "di(");
rows("Normal", ["code", 0, 23], "di'", "da'", "ci'Z<Esc>");
rows("Normal", ["quote", 0, 7], '!di"', 'da"', 'ci"X<Esc>', 'yi"P', 'di"u');
rows("Normal", ["quote", 0, 1], 'di"', 'da"');
rows("Normal", ["tag", 0, 4], "dit", "dat", "citZ<Esc>");
rows("Normal", ["para", 1, 0], "!dip", "dap", "yipP", "cipX<Esc>");
rows("Normal", ["sentence", 0, 14], "dis", "das");
rows("Normal", ["mixed", 0, 2], "diw", "diW", "daw", "ciwX<Esc>");

// --- Normal: registers ---
rows(
  "Normal",
  ["prose", 0, 4],
  '!"ayy"ap',
  '"ayw"byw"bP',
  '"ayiw"AyiwG"ap',
  '"ayyj"Ayy"aP',
  '"_ddp',
  'yiwwdiw"0P',
  'dd"1p',
  'dddd"2p',
  'dw"-P',
  '"add"ap',
  'ihi<Esc>".p',
  '"ayiwjviw"ap',
  'yiw"_diwP',
  '"Ayiw"ap',
);

// --- Normal: marks ---
rows(
  "Normal",
  ["prose", 0, 4],
  "!majd`a",
  "maj'a",
  "majd'a",
  "mawd`a",
  "jmakd`a",
  "G``",
  "G''",
  "yw`]",
  "x0`.",
  "vjl<Esc>gg`>",
  "vjl<Esc>G`<",
  "maGy`aP",
);

// --- Normal: . (repeat) ---
rows(
  "Normal",
  ["prose", 0, 0],
  "!dw.",
  "x..",
  "!ciwnew<Esc>w.",
  "A!<Esc>j.",
  "3x.",
  "dd.",
  "ihey <Esc>.",
  "~..",
  "dw2.",
  "ox<Esc>.",
  "rXl.",
  "cwZ<Esc>3w.",
  "Ihi<Esc>j.",
  "2dw.",
  "d2w.",
  "yyp.",
  "J.",
  "xu.",
);

// --- Normal: undo and redo ---
rows(
  "Normal",
  ["prose", 0, 4],
  "!xu",
  "dwu",
  "xxuu",
  "!xxuu<C-r>",
  "xxuu<C-r><C-r>",
  "ddu",
  "ciwfoo<Esc>u",
  "xu<C-r>u",
  "Ahi<Esc>u",
  "ohi<Esc>u",
  "3xu",
  "xjxu",
  "xxU",
  "u",
  "<C-r>",
  "J>>uu",
  "Rab<Esc>u",
);

// --- Normal: macros ---
rows(
  "Normal",
  ["prose", 0, 0],
  "!qaxq@a",
  "qadwq2@a",
  "qaA!<Esc>jq@a",
  "qaxjq@a@@",
  "qaihi<Esc>q@a",
  "qa0xjq2@a",
  "qaqqaxq@a",
);
rows("Normal", ["nums", 0, 0], "qa<C-a>jq@a", "qa3<C-x>jq@a");

// --- Normal: the Ctrl keys the engine binds ---
rows(
  "Normal",
  ["num", 0, 0],
  "!<C-a>",
  "!<C-x>",
  "5<C-a>",
  "3<C-x>",
  "10<C-x>",
  "<C-a>.",
  "<C-a>u",
  "2<C-a>.",
  "<C-a><C-a>",
  "<C-x><C-a>",
);
rows("Normal", ["num", 0, 2], "!<C-a>", "<C-x>");
rows("Normal", ["num", 0, 4], "<C-a>", "<C-x>");
rows("Normal", ["neg", 0, 0], "<C-a>", "5<C-a>", "<C-x>", "3<C-a>");
rows("Normal", ["neg", 0, 2], "<C-a>", "<C-x>");
rows("Normal", ["octal", 0, 0], "<C-a>", "<C-x>");
rows("Normal", ["hex", 0, 0], "<C-a>", "<C-x>", "<C-a><C-a>");
rows("Normal", ["wordnum", 0, 0], "<C-a>", "w<C-a>", "<C-x>");
rows("Normal", ["version", 0, 0], "<C-a>", "$<C-a>", "<C-x>");
rows("Normal", ["nums", 0, 0], "<C-a>j<C-a>j<C-a>", "j<C-x>", "jj<C-x>", "jj<C-a>");
rows(
  "Normal",
  ["prose", 0, 0],
  "!G<C-o>",
  "/lazy<CR><C-o>",
  "G<C-o><C-i>",
  "<C-d>",
  "G<C-u>",
  "<C-e>",
  "G<C-y>",
  "<C-n>",
  "j<C-p>",
);
rows("Normal", ["prose", 0, 0], "!<C-v>jd");

// --- Visual (characterwise) ---
rows(
  "Visual",
  ["prose", 0, 4],
  "!vd",
  "vlld",
  "!vwd",
  "ved",
  "!vjd",
  "vkd",
  "v$d",
  "v0d",
  "vbd",
  "viwd",
  "vawd",
  "vjc!<Esc>",
  "!v~",
  "veU",
  "veu",
  "verX",
  "vjJ",
  "v>",
  "vj<lt>",
  "vllohd",
  "v3ld",
  "vey$p",
  "vy",
  "vjy",
  "v<Esc>",
  "vl<Esc>0gvd",
  "vGd",
  "vggd",
  "vex",
  "veX",
  "vjD",
  "veC!<Esc>",
  "vjS!<Esc>",
  "vjR!<Esc>",
  "vjY",
  "veyP",
  "v<C-a>",
);
rows("Visual", ["prose", 1, 6], "vjd", "vkd", "vipd", "ve<Esc>");
rows("Visual", ["code", 0, 6], "vi(d", "va(d", "vi[d", "v%d", "vi(y$p");
rows("Visual", ["quote", 0, 7], 'vi"d', 'va"d', 'vi"c!<Esc>');
rows("Visual", ["title", 0, 0], "v$~", "v$U", "v$u", "veo~");
rows("Visual", ["line", 0, 4], "yiwwvep", "yiwwveP", "yiwwvp");
rows("Visual", ["nums", 0, 0], "vj<C-a>", "vjj<C-x>", "vjjg<C-a>");

// --- Visual line ---
rows(
  "Visual line",
  ["prose", 1, 6],
  "!Vd",
  "!Vjd",
  "Vkd",
  "Vyp",
  "VyP",
  "V>",
  "V<lt>",
  "VJ",
  "VkJ",
  "VU",
  "Vu",
  "V~",
  "Vjc!<Esc>",
  "Vr-",
  "VGd",
  "Vggd",
  "Vjy",
  "V<Esc>",
  "Vjx",
  "Vjo<Esc>",
  "VjX",
  "VjD",
  "VC!<Esc>",
  "VS!<Esc>",
  "VR!<Esc>",
  "Vjv<Esc>",
  "V<C-v>d",
);
rows("Visual line", ["prose", 0, 4], "yyjVp", "yyjVP", "Vj>.");
rows("Visual line", ["indent", 0, 0], "Vj>", "Vjj<lt>", "Vjj=");
rows("Visual line", ["para", 0, 0], "VipJ", "Vjd.", "Vipd");

// --- Visual block ---
rows(
  "Visual block",
  ["prose", 0, 4],
  "!<C-v>jd",
  "!<C-v>jlx",
  "<C-v>jjd",
  "<C-v>jly$p",
  "<C-v>jlyP",
  "<C-v>j$d",
  "!<C-v>jIab<Esc>",
  "!<C-v>jAab<Esc>",
  "<C-v>j$A;<Esc>",
  "<C-v>jcZ<Esc>",
  "<C-v>jlcZ<Esc>",
  "<C-v>jrX",
  "<C-v>jl~",
  "<C-v>jlU",
  "<C-v>j>",
  "<C-v>j<lt>",
  "<C-v>jlod",
  "<C-v>jlOd",
  "<C-v>j<Esc>",
  "<C-v>jJ",
  "<C-v>jD",
  "<C-v>jC!<Esc>",
  "<C-v>jlx.",
  "<C-v>jIab<Esc>j.",
  "!<C-v>jIab<Esc>u",
  "<C-v>jls!<Esc>",
  "<C-v>jlv<Esc>",
  "<C-v>jlV<Esc>",
);
rows("Visual block", ["prose", 0, 0], "<C-v>jjIx <Esc>", "<C-v>jj$A!<Esc>", "<C-v>jjl~", "<C-v>Gd");
rows("Visual block", ["nums", 0, 0], "<C-v>jj<C-a>", "<C-v>jjg<C-a>", "<C-v>jj3<C-x>");

// --- Insert ---
rows(
  "Insert",
  ["prose", 0, 4],
  "!ihi<Esc>",
  "!ahi<Esc>",
  "Ihi<Esc>",
  "!Ahi<Esc>",
  "!ohi<Esc>",
  "Ohi<Esc>",
  "3ihi<Esc>",
  "2ohi<Esc>",
  "3Ahi<Esc>",
  "2Ohi<Esc>",
  "gIhi<Esc>",
  "Ahi<Esc>0gi!<Esc>",
  "ihi<BS><Esc>",
  "i<BS><Esc>",
  "a<BS><BS><Esc>",
  "ihi<CR>x<Esc>",
  "i<CR><Esc>",
  "!i<C-w><Esc>",
  "ahi <C-w><Esc>",
  "A<C-w><Esc>",
  "A<C-w><C-w><Esc>",
  "!A<C-u><Esc>",
  "a<C-u><Esc>",
  "Ahi<C-u><Esc>",
  "i<C-o>dw<Esc>",
  "A<C-o>0X<Esc>",
  "i<C-o>~<Esc>",
  "ahi<C-o>u<Esc>",
  "3ihi<C-o>x<Esc>",
  '!yiwA <C-r>"<Esc>',
  '"ayiwo<C-r>a<Esc>',
  "yiwi<C-r>0<Esc>",
  "yyA <C-r>0<Esc>",
  "i<C-t><Esc>",
  "i<C-d><Esc>",
  "i<Del><Esc>",
  "ahi<Left>X<Esc>",
  "a<Right>X<Esc>",
  "ihi<Down>X<Esc>",
  "a<Home>X<Esc>",
  "a<End>X<Esc>",
  "cwnew<Esc>",
  "ccnew<Esc>",
  "snew<Esc>",
  "Snew<Esc>",
  "Cnew<Esc>",
  "ihi<C-c>",
  "ihi<C-[>",
);
rows("Insert", ["prose", 2, 0], "Ohi<Esc>", "ohi<Esc>", "A<CR>x<Esc>", "I<BS><Esc>");
rows(
  "Insert",
  ["indent", 1, 4],
  "ox<Esc>",
  "Ox<Esc>",
  "A<CR>x<Esc>",
  "i<C-t><Esc>",
  "i<C-d><Esc>",
  "cc!<Esc>",
  "S!<Esc>",
);
rows(
  "Insert",
  ["line", 0, 0],
  "ihello <Esc>",
  "A done<Esc>",
  "a(x)<Esc>",
  'a"q"<Esc>',
  "a[<Esc>",
  "A {<CR>}<Esc>",
);

// --- Replace ---
rows(
  "Replace",
  ["prose", 0, 4],
  "!Rxyz<Esc>",
  "!Rab<BS><Esc>",
  "Rab<BS><BS><Esc>",
  "Rab<BS><BS><BS><Esc>",
  "2Rab<Esc>",
  "Rx<Esc>.",
  "Rab<Esc>u",
  "Rab<Esc>j.",
  "Rab<CR>c<Esc>",
  "Rab<C-w><Esc>",
  "Rab<C-u><Esc>",
  "R<C-o>wZ<Esc>",
  '"ayiwR<C-r>a<Esc>',
);
rows("Replace", ["prose", 0, 16], "Rabcdefg<Esc>", "R<BS><Esc>");

export const sweepCases: readonly SweepCase[] = cases;
