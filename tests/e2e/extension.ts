import { test as base, chromium, type BrowserContext, type Frame, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { freemem, loadavg } from "node:os";

const dist = resolve("dist");

import { fixtureOrigin } from "./fixture-port";
import { decodePng } from "../png";
import type { Settings, StatusLineStyle } from "../../src/settings/settings";

export { fixtureOrigin };

/**
 * Launches Chromium with the built extension loaded (needs `npm run build`
 * first). A project sets the window through Playwright's own `viewport` and
 * `deviceScaleFactor` options (the screenshot project does); their defaults
 * are what a persistent context opens with anyway.
 *
 * `statusLineStyle` is stored before the test runs, Strip unless a spec says
 * otherwise (`test.use`), and `null` stores nothing, a fresh install's state.
 * Strip because the suites read the Mode through `statusText`, Insert included,
 * and wait on the pending keys and the Mode the strip shows; Compact and Minimal
 * show nothing in Insert, where `statusText` would read "" as it does for a Field
 * never Activated (#164). `tests/e2e/status-line-style.spec.ts` covers the others.
 */
export const test = base.extend<{
  context: BrowserContext;
  page: Page;
  statusLineStyle: StatusLineStyle | null;
}>({
  statusLineStyle: ["strip", { option: true }],
  context: async ({ viewport, deviceScaleFactor, statusLineStyle }, use, testInfo) => {
    const launching = Date.now();
    const userDataDir = mkdtempSync(resolve(tmpdir(), "vimtext-"));
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium",
      headless: true,
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
      viewport,
      deviceScaleFactor,
    });
    if (statusLineStyle) {
      // Through the service worker, before any page loads: a content script reads it on its first load.
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
      await worker.evaluate(
        (style) => chrome.storage.sync.set({ settings: { statusLineStyle: style } }),
        statusLineStyle,
      );
    }
    // Printed with a failure: the launch counts against the test's timeout, and on a stalled
    // machine it alone took 20 to 30 s in every worker at once (#79, #83). A failure that
    // shows a slow launch or a load average far above the core count may be the machine's.
    // Free memory beside it: the stalls of #83 came with about 40 MB free and most of the swap in use.
    await testInfo.attach("machine", {
      body: `browser launch ${Date.now() - launching} ms, load average ${loadavg()[0]!.toFixed(1)}, free memory ${Math.round(freemem() / 2 ** 20)} MB`,
    });
    await use(context);
    await context.close();
    // Each profile is about 5 MB; left behind, a gate run leaves ~125 of them
    // and a session of gates filled 37 GB of the temp folder.
    rmSync(userDataDir, { recursive: true, force: true });
  },
  page: async ({ context }, use) => {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error" && /VimText/.test(m.text())) errors.push(`console: ${m.text()}`);
    });
    await use(page);
    // An engine exception shows up as a wrong value otherwise; fail loudly instead.
    base.expect(errors, "VimText errors during the test").toEqual([]);
  },
});

export const expect = base.expect;

/** Chrome derives an unpacked extension's id from the SHA-256 of its absolute path. */
export const extensionId = createHash("sha256")
  .update(dist)
  .digest("hex")
  .slice(0, 32)
  .replace(/[0-9a-f]/g, (c) => String.fromCharCode("a".charCodeAt(0) + parseInt(c, 16)));

/**
 * Writes settings via the options page (the only context with chrome.storage),
 * in place of what is stored. The Status Line Style is Strip unless `settings`
 * names one, as the `test` fixture stores it.
 */
export async function setSettings(context: BrowserContext, settings: object): Promise<void> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options/options.html`);
  await page.evaluate((s) => chrome.storage.sync.set({ settings: s }), {
    statusLineStyle: "strip",
    ...settings,
  });
  await page.close();
}

/**
 * Resolves once the content script has run in `where` (a page or a frame) and
 * its settings have arrived (the options page marks the same once it shows
 * them, see `openOptions`): it marks its document for each, so no spec
 * guesses how long `document_idle` and the storage read take. Before the
 * settings arrive an Esc is only remembered and the keys typed after it are
 * the page's, which a spec that types right after Esc read as a flake (#79:
 * `cwslow` typed into the textarea). The window itself is tested on purpose in
 * `tests/unit/sessions.test.ts` and `lexical.spec.ts` (#79).
 */
export async function ready(where: Page | Frame): Promise<void> {
  await where.waitForSelector('html[data-vimtext="ready"]', { state: "attached" });
}

/**
 * What the Status Line host VimText injects next to an activated Field shows, in that page
 * or frame: the strip's text, the badge's (#164), or "" when neither shows.
 */
export function statusText(page: Page | Frame): Promise<string> {
  return page.evaluate(() => {
    const host = document.querySelector("vimtext-status") as HTMLElement | null;
    const root = host?.shadowRoot;
    if (!root || host!.hidden) return "";
    // The strip, else the badge (#164), unless it is hidden or out of sight with its Field off
    // screen. A faded badge reads: it is still painted, faintly.
    for (const [shown, text] of [
      [".host:not([hidden])", ".bar"],
      [".badge:not([hidden])", ""],
    ] as const) {
      const el = root.querySelector(shown);
      if (!el || getComputedStyle(el).visibility === "hidden") continue;
      return (text ? el.querySelector(text) : el)?.textContent ?? "";
    }
    return "";
  });
}

/** The id of the focused element; `<body>`, which has none, reads "". */
export function focusedId(page: Page): Promise<string | null> {
  return page.evaluate(() => document.activeElement?.id ?? null);
}

/**
 * Holds every `chrome.storage.sync.get` in the context's extension pages until
 * the test calls `releaseStorageReads` on that page, as a loaded machine delays
 * them (#150): a person can then act on the options page or the popup before its
 * first read of the settings lands. Held by the test, not for a fixed time, so a
 * stalled runner cannot let the read land before the test looks. Every read
 * before the release waits for it, the test's own `storedSettings` included, so
 * one made before `releaseStorageReads` waits until the test times out. Reads
 * after it pass straight through. The hold starts again in each new document:
 * after a reload or a navigation the page needs another release. The content
 * script's own reads are untouched: it runs in another world.
 */
export async function holdStorageReads(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const sync = globalThis.chrome?.storage?.sync;
    if (!sync) return;
    const get = sync.get.bind(sync) as (...args: unknown[]) => Promise<unknown>;
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    Object.assign(globalThis, { releaseStorageReads: release });
    Object.assign(sync, { get: (...args: unknown[]) => released.then(() => get(...args)) });
  });
}

/** Lets the reads `holdStorageReads` holds in the page `page` is on land. */
export async function releaseStorageReads(page: Page): Promise<void> {
  await page.evaluate(() =>
    (globalThis as unknown as { releaseStorageReads: () => void }).releaseStorageReads(),
  );
}

/** The settings as stored, read through the extension page `page` is on. */
export function storedSettings(page: Page): Promise<Settings | undefined> {
  return page.evaluate(
    async () => (await chrome.storage.sync.get("settings"))["settings"] as Settings | undefined,
  );
}

/**
 * Opens the options page once it shows the stored settings and takes input: it
 * marks its document as the content script does. A read before then sees the
 * markup's defaults, so a `not.toBeChecked()` would pass on any setting (#150).
 */
export async function openOptions(page: Page): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/options/options.html`);
  await ready(page);
}

/**
 * Toggles a Plugin in the options page and waits until it is stored; it applies at the next
 * Activation, the rule the vimrc follows. The checkbox ticks before the write lands, and a
 * page left then may never write it: the keys typed next met the Plugin off (#150).
 */
export async function setPlugin(page: Page, plugin: "surround" | "targets", on: boolean): Promise<void> {
  await openOptions(page);
  await page.locator(`#plugin-${plugin}`).setChecked(on);
  await base.expect.poll(async () => (await storedSettings(page))?.plugins?.[plugin] ?? false).toBe(on);
}

/** Opens the textarea fixture with VimText Activated on `#ta`, the caret at its start. */
export async function openActivated(page: Page): Promise<void> {
  await page.goto("/textarea.html");
  await ready(page);
  await activateAtStart(page, "#ta");
}

/**
 * Focuses a Field, parks the caret at its start and Activates VimText with Esc.
 * A textarea or input takes `setSelectionRange`; a contenteditable host a
 * collapsed native selection at its start.
 */
export async function activateAtStart(page: Page, selector = "#in"): Promise<void> {
  const field = page.locator(selector);
  await field.focus();
  await field.evaluate((el: HTMLElement) => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.setSelectionRange(0, 0);
    else el.ownerDocument.getSelection()!.collapse(el, 0);
  });
  await page.keyboard.press("Escape");
  await base.expect.poll(() => statusText(page)).toContain("NORMAL");
}

/**
 * Opens the command line with `line`'s first character, types the rest,
 * presses Enter and waits for the Status Line to show `notice`.
 */
export async function submitForNotice(page: Page, line: string, notice: string): Promise<void> {
  await page.keyboard.press(line[0]!);
  await base.expect.poll(() => statusText(page)).toContain(line[0]!);
  await page.keyboard.type(line.slice(1));
  await page.keyboard.press("Enter");
  await base.expect.poll(() => statusText(page)).toContain(notice);
}

/** Two command lines whose Enter ends in a notice: one the engine's, one VimText's own (#90). */
export const noticeLines = [
  { line: "/zzz", notice: "No match found" },
  { line: ":w", notice: "nothing to write" },
];

/** The text of each direct child block of a contenteditable host, a no-break space read as the space it renders as. */
export function blockTexts(page: Page | Frame, selector: string): Promise<string[]> {
  return page
    .locator(selector)
    .evaluate((el) => [...el.children].map((c) => (c.textContent ?? "").replace(/\u00a0/g, " ")));
}

/**
 * The page editor's own text, one line per block, read through the fixture's
 * `window.modelText()` from the editor's model, not the DOM: the read that
 * shows a Diverged Edit, which the DOM hides. Each rich-editor fixture
 * (tests/fixtures/quill.ts and the others) exposes it.
 */
export function modelText(page: Page | Frame): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { modelText(): string[] }).modelText());
}

/**
 * The page editor's own selection, read through the fixture's
 * `window.modelSelection()` from the editor's model, in that editor's own
 * terms (ProseMirror `{ anchor, head }` positions, Slate's `editor.selection`,
 * Quill's `{ index, length }`, Lexical's anchor and focus `{ key, offset, type }`).
 * The read that shows an editor holding a selection other than the DOM's,
 * which only a debugging session would otherwise find (#76's `:q` regression).
 */
export function modelSelection(page: Page | Frame): Promise<unknown> {
  return page.evaluate(() => (window as unknown as { modelSelection(): unknown }).modelSelection());
}

/**
 * The text the native selection covers in that page or frame: a Normal-mode
 * cursor's character. With `shadowHost`, the selection inside that element's
 * open shadow root, read through Chromium's `ShadowRoot.getSelection`: the
 * document's selection is retargeted to the host there.
 */
export function selectedText(page: Page | Frame, shadowHost?: string): Promise<string> {
  return page.evaluate((hostSelector) => {
    if (!hostSelector) return document.getSelection()?.toString() ?? "";
    const root = document.querySelector(hostSelector)!.shadowRoot as ShadowRoot & {
      getSelection(): Selection;
    };
    return root.getSelection().toString();
  }, shadowHost);
}

/**
 * The character just after a collapsed native selection, read from the DOM in
 * that page or frame: the Normal-mode Cursor's character on a contenteditable
 * Field, whose selection there is a caret before it (ADR 0009). "" when the
 * caret ends its line (an empty block, before a `<br>` or a block boundary),
 * null when the selection is not collapsed. With `shadowHost`, the selection
 * inside that element's open shadow root, as for `selectedText`.
 */
export function cursorChar(page: Page | Frame, shadowHost?: string): Promise<string | null> {
  return page.evaluate((hostSelector) => {
    const sel = hostSelector
      ? (
          document.querySelector(hostSelector)!.shadowRoot as ShadowRoot & { getSelection(): Selection }
        ).getSelection()
      : document.getSelection()!;
    if (!sel.isCollapsed || !sel.anchorNode) return null;
    let node: Node | null = sel.anchorNode;
    const offset = sel.anchorOffset;
    if (node instanceof Text && offset < node.data.length) return node.data[offset]!;
    const endsLine = (n: Node) =>
      n instanceof HTMLBRElement ||
      (n instanceof HTMLElement && !getComputedStyle(n).display.startsWith("inline"));
    /** The node after `n`'s subtree in document order, or null past a line's end. */
    const after = (n: Node | null): Node | null => {
      while (n && !n.nextSibling) {
        n = n.parentNode;
        if (!n || endsLine(n)) return null;
      }
      return n?.nextSibling ?? null;
    };
    node =
      !(node instanceof Text) && offset < node.childNodes.length ? node.childNodes[offset]! : after(node);
    while (node) {
      if (endsLine(node)) return "";
      if (node instanceof Text && node.data.length) return node.data[0]!;
      node = node.firstChild ?? after(node);
    }
    return "";
  }, shadowHost);
}

/** A rect as a test compares it: rounded to the pixel. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The Cursor VimText draws on a contenteditable Field (ADR 0009), as the user
 * sees it: its box in the frame's viewport and its shape, null when none is
 * drawn. Like `statusText`, a sanctioned read of the Status Line host
 * (CODING_STANDARDS rule 6): it returns only what the user sees.
 */
export function drawnCursor(page: Page | Frame): Promise<(Box & { shape: string }) | null> {
  return page.evaluate(() => {
    for (const host of document.querySelectorAll("vimtext-status")) {
      const el = host.shadowRoot?.querySelector(".cursor") as HTMLElement | null;
      if (!el || el.style.display === "none") continue;
      const r = el.getBoundingClientRect();
      return {
        shape: el.dataset.shape ?? "",
        left: Math.round(r.left),
        top: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
    }
    return null;
  });
}

/**
 * The box of the character after the collapsed caret, read from the page's
 * DOM: its Range's last client rect with a width (a character split by a soft
 * wrap). Null when the selection is not a caret inside a text node.
 */
export function caretCharBox(page: Page | Frame, shadowHost?: string): Promise<Box | null> {
  return page.evaluate((hostSelector) => {
    const sel = hostSelector
      ? (
          document.querySelector(hostSelector)!.shadowRoot as ShadowRoot & { getSelection(): Selection }
        ).getSelection()
      : document.getSelection()!;
    const node = sel.anchorNode;
    if (!sel.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE) return null;
    if (sel.anchorOffset >= (node as Text).data.length) return null;
    const range = document.createRange();
    range.setStart(node, sel.anchorOffset);
    range.setEnd(node, sel.anchorOffset + 1);
    const r = [...range.getClientRects()].filter((x) => x.width > 0).at(-1);
    if (!r) return null;
    return {
      left: Math.round(r.left),
      top: Math.round(r.top),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  }, shadowHost);
}

/** Within a pixel: the block is placed from the same rect, rounded on its own. */
export function near(a: Box | null, b: Box | null): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.left - b.left) <= 1 &&
    Math.abs(a.top - b.top) <= 1 &&
    Math.abs(a.width - b.width) <= 1 &&
    Math.abs(a.height - b.height) <= 1
  );
}

/** The mean brightness (0–255) of what Chromium painted in `box` of the viewport, read from a screenshot (CODING_STANDARDS rule 14). */
export async function brightness(page: Page, box: Box): Promise<number> {
  const png = decodePng(
    await page.screenshot({ clip: { x: box.left, y: box.top, width: box.width, height: box.height } }),
  );
  let sum = 0;
  for (let y = 0; y < png.height; y++)
    for (let x = 0; x < png.width; x++) {
      const [r, g, b] = png.at(x, y);
      sum += (r + g + b) / 3;
    }
  return sum / (png.width * png.height);
}

/**
 * The box (viewport px) of a solid patch Chromium painted in `rgb` inside
 * `area`, null when none is there (CODING_STANDARDS rule 14). A pixel counts
 * within 12 of `rgb` on each channel and holding its tint (blue minus red);
 * a row or column counts with a run of 8 such pixels. A text's antialiased
 * edges, grey on white or tinted over a selection highlight, come near a dark
 * colour here and there, never in a solid run: #164's badge detector matched
 * both before it counted runs.
 */
export async function paintedBox(
  page: Page,
  area: Box,
  rgb: readonly [number, number, number],
): Promise<Box | null> {
  const clip = {
    x: Math.round(area.left),
    y: Math.round(area.top),
    width: Math.round(area.width),
    height: Math.round(area.height),
  };
  const png = decodePng(await page.screenshot({ clip, animations: "disabled" }));
  const tint = rgb[2] - rgb[0];
  const near = ([r, g, b]: readonly number[]) =>
    Math.abs(r! - rgb[0]) <= 12 &&
    Math.abs(g! - rgb[1]) <= 12 &&
    Math.abs(b! - rgb[2]) <= 12 &&
    Math.abs(b! - r! - tint) <= 6;
  const rows = new Array<number>(png.height).fill(0);
  const cols = new Array<number>(png.width).fill(0);
  for (let y = 0; y < png.height; y++)
    for (let x = 0; x < png.width; x++) {
      if (!near(png.at(x, y))) continue;
      rows[y]!++;
      cols[x]!++;
    }
  const solid = (counts: number[]) => counts.flatMap((n, i) => (n >= 8 ? [i] : []));
  const [ys, xs] = [solid(rows), solid(cols)];
  if (!ys.length || !xs.length) return null;
  const [left, right, top, bottom] = [xs[0]!, xs.at(-1)!, ys[0]!, ys.at(-1)!];
  return { left: clip.x + left, top: clip.y + top, width: right - left + 1, height: bottom - top + 1 };
}

/** How many Status Line hosts VimText has on the page; one per live Session. */
export function hostCount(page: Page | Frame): Promise<number> {
  return page.evaluate(() => document.querySelectorAll("vimtext-status").length);
}

/** What the content script of a tab's top frame reports (the popup's `vimtext:status` query). */
export interface ContentStatus {
  /** The Site origin: the top page's. */
  origin: string;
  /** True while the top frame's lifecycle MutationObserver is connected (only while a Session exists). */
  observing: boolean;
}

/**
 * Asks the content script of the fixture tab's top frame for its status,
 * through an extension page (the only context with `chrome.tabs`). Pinned to
 * frame 0: without it every frame answers and the first one wins. Tabs without
 * the content script (extension pages themselves) do not answer and are skipped.
 */
export async function contentStatus(context: BrowserContext): Promise<ContentStatus> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options/options.html`);
  const statuses = await page.evaluate(async (origin) => {
    const tabs = await chrome.tabs.query({});
    const answers: ContentStatus[] = [];
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        const res = (await chrome.tabs.sendMessage(
          tab.id,
          { type: "vimtext:status" },
          { frameId: 0 },
        )) as ContentStatus;
        if (res?.origin === origin) answers.push(res);
      } catch {
        // no content script in this tab
      }
    }
    return answers;
  }, fixtureOrigin);
  await page.close();
  if (statuses.length !== 1) throw new Error(`expected one fixture tab, got ${statuses.length}`);
  return statuses[0]!;
}
