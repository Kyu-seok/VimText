import type { Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { test, expect, ready, statusText, setSettings, fixtureOrigin, extensionId } from "./extension";
import { openMonaco, focusMonaco, withEditor } from "./monaco";
import { sweepCases, type SweepCase, type SweepMode } from "../sweep/cases";
import { sweepExceptions, type SweepKind } from "../sweep/exceptions";
import type { Oracle, SweepResult } from "../sweep/oracle";

/**
 * The key sweep: every row of tests/sweep/cases.ts run on each Field kind from
 * the same text and cursor, its text and Normal-mode cursor compared with
 * Neovim's (tests/sweep/oracle.json, from `npm run sweep:oracle`) or with the
 * row's known difference (tests/sweep/exceptions.ts). Each row loads a fresh
 * page, so no undo history, register, mark or last change carries over, as
 * none does between the oracle's Neovim runs.
 *
 * The gate runs the rows marked smoke; `npm run sweep` runs them all
 * (VIMTEXT_SWEEP=full) and `npm run sweep:table` prints what differed.
 * VIMTEXT_SWEEP_ROWS=<regex> runs only the rows whose names match.
 */

const only = process.env.VIMTEXT_SWEEP_ROWS ? new RegExp(process.env.VIMTEXT_SWEEP_ROWS) : null;
const full = process.env.VIMTEXT_SWEEP === "full" || !!only;
// Each test loads its own pages: `npm run sweep --workers=N` spreads them over N browsers.
test.describe.configure({ mode: "parallel" });
const oracle = JSON.parse(readFileSync("tests/sweep/oracle.json", "utf8")) as Oracle;

interface FieldKind {
  name: SweepKind | "engine alone";
  /** Takes only the rows whose text is one line. */
  singleLine?: boolean;
  /** No VimText: what the engine itself does with a row, reported beside the Fields' results and never failing the sweep. */
  reference?: boolean;
  /**
   * VimText's write lands after the key (ADR 0008, ADR 0010), so a read right
   * after the keys can still show the text before it: one that matches only
   * because nothing has landed yet (`xxU` on a contenteditable read as Vim's).
   */
  settles?: boolean;
  /** Loads a fresh page with the row's text in the Field and the caret on the row's cursor, not yet Activated. */
  load(page: Page, c: SweepCase): Promise<void>;
  read(page: Page): Promise<SweepResult>;
}

/** The (line, column) of `offset` in `text`. */
function lineCol(text: string, offset: number): [number, number] {
  const before = text.slice(0, offset).split("\n");
  return [before.length - 1, before.at(-1)!.length];
}

function offsetOf(text: readonly string[], [line, col]: readonly [number, number]): number {
  return text.slice(0, line).reduce((n, l) => n + l.length + 1, 0) + col;
}

/** A textarea or input: the Normal-mode cursor is the selection's start (the character selected, or a caret at a line's end). */
function nativeField(name: SweepKind, selector: string, singleLine: boolean): FieldKind {
  return {
    name,
    singleLine,
    async load(page, c) {
      await page.goto("/textarea.html");
      await ready(page);
      await page.locator(selector).evaluate(
        (el: HTMLTextAreaElement, [value, at]) => {
          el.value = value as string;
          el.focus();
          el.setSelectionRange(at as number, at as number);
        },
        [c.text.join("\n"), offsetOf(c.text, c.cursor)] as const,
      );
    },
    async read(page) {
      const { value, start } = await page
        .locator(selector)
        .evaluate((el: HTMLTextAreaElement) => ({ value: el.value, start: el.selectionStart }));
      return { text: value.split("\n"), cursor: lineCol(value, start) };
    },
  };
}

/**
 * A contenteditable host of one `<div>` per line, `white-space: pre-wrap` so
 * an indent is text. Read back as lines (a block or a `<br>` that is not a
 * block's last node ends one) and the Normal-mode cursor as the caret before
 * its character (ADR 0009).
 */
const contenteditable: FieldKind = {
  name: "contenteditable",
  settles: true,
  async load(page, c) {
    await page.goto("/contenteditable.html");
    await ready(page);
    await page.locator("#ce").evaluate(
      (host: HTMLElement, [lines, [line, col]]) => {
        host.style.whiteSpace = "pre-wrap";
        host.replaceChildren(
          ...(lines as string[]).map((l) => {
            const div = document.createElement("div");
            div.append(l === "" ? document.createElement("br") : l);
            return div;
          }),
        );
        host.focus();
        const block = host.children[line as number]!;
        const sel = document.getSelection()!;
        if (block.firstChild instanceof Text) sel.collapse(block.firstChild, col as number);
        else sel.collapse(block, 0);
      },
      [c.text, c.cursor] as const,
    );
  },
  read(page) {
    return page.locator("#ce").evaluate((host: HTMLElement) => {
      const sel = document.getSelection()!;
      const caret = sel.rangeCount ? { node: sel.anchorNode, offset: sel.anchorOffset } : null;
      const lines = [""];
      let cursor: [number, number] = [-1, -1];
      // True at the start of a line nothing has been put on yet.
      let fresh = true;
      const at = () => (cursor = [lines.length - 1, lines.at(-1)!.length]);
      const isBlock = (n: Node) =>
        n instanceof HTMLElement && !getComputedStyle(n).display.startsWith("inline");
      const walk = (node: Node) => {
        if (node instanceof Text) {
          const data = node.data;
          for (let i = 0; i <= data.length; i++) {
            if (caret?.node === node && caret.offset === i) at();
            const ch = data[i];
            if (ch === undefined || ch === "﻿") continue;
            lines[lines.length - 1] += ch === " " ? " " : ch;
          }
          if (data.replace(/﻿/g, "")) fresh = false;
          return;
        }
        if (node instanceof HTMLBRElement) {
          const block = node.parentElement!;
          if (block.lastChild === node) fresh = false;
          else {
            lines.push("");
            fresh = true;
          }
          return;
        }
        const block = node !== host && isBlock(node);
        if (block) {
          if (!fresh) lines.push("");
          fresh = true;
        }
        node.childNodes.forEach((child, i) => {
          if (caret?.node === node && caret.offset === i) at();
          walk(child);
        });
        if (caret?.node === node && caret.offset === node.childNodes.length) at();
        if (block) fresh = false;
      };
      walk(host);
      return { text: lines, cursor };
    });
  },
};

/** A Monaco Field (ADR 0010), on Monaco's textarea input or its EditContext. */
function monaco(name: SweepKind, editContext: boolean): FieldKind {
  return {
    name,
    settles: true,
    async load(page, c) {
      await openMonaco(page, { editContext });
      await withEditor(page, (ed, text) => ed.setValue(text), c.text.join("\n"));
      await focusMonaco(page, offsetOf(c.text, c.cursor));
    },
    read(page) {
      return withEditor(
        page,
        (ed) => {
          const p = ed.getPosition()!;
          return {
            text: ed.getValue().split("\n"),
            cursor: [p.lineNumber - 1, p.column - 1] as [number, number],
          };
        },
        null,
      );
    },
  };
}

/**
 * The engine alone (tests/fixtures/codemirror.ts), from 127.0.0.1, an origin
 * whose Site Policy is off: where a Field's result is the engine's, the
 * difference is the engine's (CODING_STANDARDS rule 3).
 */
const engineAlone: FieldKind = {
  name: "engine alone",
  reference: true,
  async load(page, c) {
    if (!policyOff.has(page.context())) {
      await setSettings(page.context(), {
        enabled: true,
        sites: { [referenceOrigin]: "off" },
        vimrc: "",
        plugins: {},
      });
      policyOff.add(page.context());
    }
    await page.goto(`${referenceOrigin}/codemirror.html`);
    await page.waitForFunction(() => "sweepEditor" in window);
    await page.evaluate(
      ([text, at]) =>
        (window as unknown as { sweepEditor(t: string, o: number): void }).sweepEditor(text, at),
      [c.text.join("\n"), offsetOf(c.text, c.cursor)] as const,
    );
  },
  async read(page) {
    const { text, head } = await page.evaluate(() =>
      (window as unknown as { sweepRead(): { text: string; head: number } }).sweepRead(),
    );
    return { text: text.split("\n"), cursor: lineCol(text, head) };
  },
};
const referenceOrigin = fixtureOrigin.replace("localhost", "127.0.0.1");
const policyOff = new WeakSet<object>();

const kinds: FieldKind[] = [
  nativeField("textarea", "#ta", false),
  nativeField("input", "#in", true),
  contenteditable,
  monaco("monaco", false),
  monaco("monaco edit-context", true),
  ...(full ? [engineAlone] : []),
];

/** Vim's key notation as Playwright key presses: `<C-a>` is `Control+a`, a run of plain characters is typed. */
function presses(keys: string): { press?: string; type?: string }[] {
  const named: Record<string, string> = {
    Esc: "Escape",
    CR: "Enter",
    BS: "Backspace",
    Del: "Delete",
    Tab: "Tab",
    lt: "<",
    Left: "ArrowLeft",
    Right: "ArrowRight",
    Up: "ArrowUp",
    Down: "ArrowDown",
    Home: "Home",
    End: "End",
  };
  const out: { press?: string; type?: string }[] = [];
  for (const [, token, plain] of keys.matchAll(/<([^<>]+)>|([^<]+|<)/g)) {
    if (plain) out.push({ type: plain });
    else if (token!.startsWith("C-")) out.push({ press: `Control+${token!.slice(2)}` });
    else if (named[token!]) out.push({ press: named[token!] });
    else throw new Error(`no Playwright key for <${token}>`);
  }
  return out;
}

const same = (a: SweepResult, b: SweepResult) => JSON.stringify(a) === JSON.stringify(b);

/** What a row left on one kind, beside what was expected of it. */
interface Outcome {
  row: string;
  kind: FieldKind["name"];
  got: SweepResult;
  nvim: SweepResult;
  expected: SweepResult;
  /** The exception's reason, when one names the row and kind. */
  why?: string;
  /** Ctrl and named keys whose keydown reached the page's own listener unprevented. */
  pageKeys: string[];
}

/**
 * Runs one row in a fresh page. Session State (the registers, the last search
 * and `f` target, kept for every tab of the browser session) is cleared first
 * from `extension`, an extension page, as Neovim starts each row with none.
 */
async function runRow(page: Page, extension: Page, kind: FieldKind, c: SweepCase): Promise<Outcome> {
  const entry = oracle.cases[c.name];
  const stale =
    !entry ||
    entry.keys !== c.setup + c.keys ||
    JSON.stringify([entry.text, entry.cursor]) !== JSON.stringify([c.text, c.cursor]);
  if (stale)
    throw new Error(
      `tests/sweep/oracle.json has no result for "${c.name}" as it is: run npm run sweep:oracle`,
    );
  const exception = sweepExceptions.find((e) => e.row === c.name && e.kinds.includes(kind.name as SweepKind));
  const expected = exception?.got ?? entry.result;

  await page.goto("about:blank");
  await extension.evaluate(() => chrome.storage.session.clear());
  const errors: string[] = [];
  const onError = (e: Error) => errors.push(e.message);
  page.on("pageerror", onError);
  await kind.load(page, c);
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { sweepKeys: string[] }).sweepKeys = seen;
    window.addEventListener("keydown", (e) => {
      const modifier = ["Control", "Shift", "Alt", "Meta"].includes(e.key);
      if (!e.defaultPrevented && !modifier && (e.ctrlKey || e.key.length > 1))
        seen.push(`${e.ctrlKey ? "C-" : ""}${e.key}`);
    });
  });
  if (!kind.reference) {
    await page.keyboard.press("Escape");
    await expect.poll(() => statusText(page)).toContain("NORMAL");
  }
  await page.evaluate(() => ((window as unknown as { sweepKeys: string[] }).sweepKeys.length = 0));
  for (const p of presses(c.setup + c.keys)) {
    if (p.press) await page.keyboard.press(p.press);
    else await page.keyboard.type(p.type!);
  }
  /** The kind's text and cursor, with the Mode when it is not Normal and the page errors when there are any. */
  const read = async (): Promise<SweepResult> => {
    const result = await kind.read(page);
    const mode = kind.reference
      ? null
      : /VISUAL( LINE| BLOCK)?|INSERT|REPLACE/.exec(await statusText(page))?.[0];
    return { ...result, ...(mode ? { mode } : {}), ...(errors.length ? { errors: [...errors] } : {}) };
  };
  let got = await read();
  // Read again until the result holds for 150 ms, then wait up to a second for it to become the expected one.
  for (let again = got; kind.settles; got = again) {
    await page.waitForTimeout(150);
    again = await read();
    if (same(again, got)) break;
  }
  for (const deadline = Date.now() + 1000; !same(got, expected) && Date.now() < deadline;) {
    await page.waitForTimeout(25);
    got = await read();
  }
  page.off("pageerror", onError);
  const pageKeys = await page.evaluate(() => (window as unknown as { sweepKeys: string[] }).sweepKeys);
  return { row: c.name, kind: kind.name, got, nvim: entry.result, expected, why: exception?.why, pageKeys };
}

const modes: SweepMode[] = ["Normal", "Visual", "Visual line", "Visual block", "Insert", "Replace"];
const fmt = (r: SweepResult) =>
  `${JSON.stringify(r.text.join("\n"))} @${r.cursor.join(":")}${r.mode ? ` in ${r.mode}` : ""}${r.errors ? `, errors ${r.errors.join("; ")}` : ""}`;

for (const kind of kinds) {
  for (const mode of modes) {
    const rows = sweepCases.filter(
      (c) =>
        c.mode === mode &&
        (full || c.smoke) &&
        (!only || only.test(c.name)) &&
        (!kind.singleLine || c.text.length === 1),
    );
    if (!rows.length) continue;
    test(`sweep: ${kind.name}, ${mode} (${rows.length} rows)`, async ({ page, context }, testInfo) => {
      test.setTimeout(30_000 + rows.length * 5_000);
      // The fixture's `page` fails the test on any VimText error: here it is the extension page,
      // and the rows run in a page of their own, whose errors are part of a row's result.
      await page.goto(`chrome-extension://${extensionId}/options/options.html`);
      const rowPage = await context.newPage();
      const outcomes: Outcome[] = [];
      for (const c of rows) outcomes.push(await runRow(rowPage, page, kind, c));
      const differs = outcomes.filter((o) => !same(o.got, o.nvim));
      const unexpected = outcomes.filter((o) => !same(o.got, o.expected));
      mkdirSync("test-results/sweep", { recursive: true });
      writeFileSync(
        `test-results/sweep/${kind.name} ${mode}.json`.replace(/ /g, "-"),
        JSON.stringify({ kind: kind.name, mode, rows: rows.length, differs, unexpected }, null, 1),
      );
      if (kind.reference) return;
      expect(
        unexpected.map(
          (o) =>
            `${o.row}: VimText ${fmt(o.got)}, expected ${fmt(o.expected)}${o.why ? "" : " (Neovim)"}` +
            `${o.pageKeys.length ? `, the page saw ${o.pageKeys.join(" ")}` : ""}` +
            `\n  exception: ${JSON.stringify({ row: o.row, kinds: [o.kind], got: o.got })}`,
        ),
        `${testInfo.title}: rows whose result is neither Neovim's nor a known exception's`,
      ).toEqual([]);
    });
  }
}
