import {
  test,
  expect,
  ready,
  activateAtStart,
  modelText,
  modelSelection,
  statusText,
  submitForNotice,
  noticeLines,
} from "./extension";
import type { Page } from "@playwright/test";

/**
 * VimText on the pinned Slate build (slate 0.147.4, slate-react 0.147.5,
 * slate-history 0.144.0; #54, ADR 0008) through the built extension: real
 * keys, Slate's own model read back (`modelText`, and `slateDoc` for its
 * marks; see tests/fixtures/slate.ts), never the DOM. Slate takes its edits
 * only from `beforeinput` and never reads the DOM back, so under `execCommand`
 * alone every write was a Diverged Edit its next render silently put back
 * (docs/research/editor-write-paths.md, "Slate"). Each write step now offers
 * the edit as a synthetic `beforeinput`, which Slate takes over. After each
 * write a real keystroke in Insert, in the same block, shows the write
 * survived in the model.
 */

const HOST = "#editor";

const ORIGINAL = ["the quick brown fox", "a heading", "first item", "second item", "last line"];

function slateDoc(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { slateDoc(): string[] }).slateDoc());
}

function slateUndos(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { slateUndos(): number }).slateUndos());
}

test.beforeEach(async ({ page }) => {
  await page.goto("/slate.html");
  await ready(page);
  await activateAtStart(page, HOST);
});

test("the fixture's model reads back one line per block", async ({ page }) => {
  await expect.poll(() => modelText(page)).toEqual(ORIGINAL);
  await expect
    .poll(() => slateDoc(page))
    .toEqual(["the <b>quick brown</b> fox", "h1:a heading", "li:first item", "li:second item", "last line"]);
});

/** Insert `text` with real keys at the cursor and go back to Normal: Slate's own input after VimText's write. */
async function typeAfter(page: Page, text: string): Promise<void> {
  await page.keyboard.type("i");
  await page.keyboard.type(text);
  await page.keyboard.press("Escape");
}

test("x r cw inside the bold run keep it bold; dw across its edge trims both sides", async ({ page }) => {
  await page.keyboard.type("wx");
  await expect.poll(async () => (await slateDoc(page))[0]).toBe("the <b>uick brown</b> fox");
  await page.keyboard.type("lrX");
  await expect.poll(async () => (await slateDoc(page))[0]).toBe("the <b>uXck brown</b> fox");
  await page.keyboard.type("wcw");
  await page.keyboard.type("lazy");
  await page.keyboard.press("Escape");
  // `cw` on `brown`, the bold run's last word: `lazy` goes in the run that
  // held `brown` (owner decision on #63). Typed right after `cw`, it reaches
  // Slate as a write on the side of the boundary that held `brown`, and Slate
  // types into the leaf that write names (red on main, which wrote it at the
  // start of ` fox`). A key typed later is Chromium's own and takes the style
  // before the boundary, the same outcome. Each path pinned deterministically:
  // tests/unit/contenteditable-field.test.ts, "text typed while a deletion at
  // a run's end settles is written in that run"; tests/unit/chromium-facts.test.ts,
  // "Marks at a write's edges".
  await expect.poll(async () => (await slateDoc(page))[0]).toBe("the <b>uXck lazy</b> fox");
  await typeAfter(page, "!");
  await expect.poll(async () => (await modelText(page))[0]).toBe("the uXck laz!y fox");
  await page.keyboard.type("0dw");
  await expect.poll(async () => (await slateDoc(page))[0]).toBe("<b>uXck laz!y</b> fox");
  await typeAfter(page, "A");
  await expect.poll(async () => (await modelText(page))[0]).toBe("AuXck laz!y fox");
  await expect.poll(async () => (await modelText(page)).slice(1)).toEqual(ORIGINAL.slice(1));
});

/**
 * Owner decision on #63, with nothing deleted: the Insert caret on a run's
 * edge takes the side before it, as native typing there would. Typed right
 * after `a` or `i`, the key reaches Slate as a write while the caret settles
 * (`Session.typeWhileWriting`), at the caret's side (red on main, which wrote
 * it at the start of the run after); typed later, Chromium's own typing takes
 * the style before the boundary, the same outcome. Each path pinned
 * deterministically: tests/unit/contenteditable-field.test.ts, "text typed
 * while the caret settles is written on the caret's side";
 * tests/unit/chromium-facts.test.ts, "Marks at a write's edges".
 */
test("a at the end of the bold run types bold; i on its first character types plain", async ({ page }) => {
  await page.keyboard.type("wwea");
  await page.keyboard.type("S");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await slateDoc(page))[0]).toBe("the <b>quick brownS</b> fox");
  await page.keyboard.type("0wi");
  await page.keyboard.type("Y");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await slateDoc(page))[0]).toBe("the Y<b>quick brownS</b> fox");
});

test("r and cw across the bold run's edge replace text on both sides of it", async ({ page }) => {
  await page.keyboard.type("c2w");
  await page.keyboard.type("one");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await modelText(page))[0]).toBe("one brown fox");
  await typeAfter(page, "!");
  await expect.poll(async () => (await modelText(page))[0]).toBe("on!e brown fox");
  await page.keyboard.type("l3rZ");
  await expect.poll(async () => (await modelText(page))[0]).toBe("on!ZZZrown fox");
  await typeAfter(page, "<");
  await expect.poll(async () => (await modelText(page))[0]).toBe("on!ZZ<Zrown fox");
  await expect.poll(async () => (await modelText(page)).slice(1)).toEqual(ORIGINAL.slice(1));
});

test("dw on a whole bold word deletes it", async ({ page }) => {
  await page.keyboard.type("wdw");
  await expect.poll(async () => (await slateDoc(page))[0]).toBe("the <b>brown</b> fox");
  await page.keyboard.type("dw");
  await expect.poll(async () => (await modelText(page))[0]).toBe("the fox");
  await typeAfter(page, "big ");
  await expect.poll(async () => (await modelText(page))[0]).toBe("the big fox");
  await expect.poll(async () => (await modelText(page)).slice(1)).toEqual(ORIGINAL.slice(1));
});

test("dd removes a block from Slate's model; a real keystroke after it lands at the cursor", async ({
  page,
}) => {
  await page.keyboard.type("dd");
  await expect.poll(() => modelText(page)).toEqual(ORIGINAL.slice(1));
  await typeAfter(page, "Z");
  await expect.poll(async () => (await modelText(page))[0]).toBe("Za heading");
  await page.keyboard.type("Gdd");
  await expect.poll(() => modelText(page)).toEqual(["Za heading", "first item", "second item"]);
  await typeAfter(page, "Q");
  await expect.poll(async () => (await modelText(page))[2]).toBe("Qsecond item");
});

/**
 * A linewise delete from the first line is one deletion from the text's start
 * to the start of the line after it (#158; docs/engine-seams.md, "A range from
 * a block's start to the next block's"). `dd` ends at the heading, a sibling
 * of the first paragraph, and Slate's `deleteFragment` removes the whole
 * block: Vim's result.
 */
test("dd from the first line removes its block, the heading below keeping its kind (#158)", async ({
  page,
}) => {
  await page.keyboard.type("dd");
  await expect
    .poll(() => slateDoc(page))
    .toEqual(["h1:a heading", "li:first item", "li:second item", "last line"]);
});

/**
 * Accepted limitation (#158, DESIGN.md "Accepted limitations"): `2dd` and
 * `Vjd` end at a list item nested in the `ul`, so Slate unhangs the range to
 * the end of the heading and leaves it empty. These tests, and the `u` and
 * Backspace ones below, assert what Slate gives today, not Vim's result, on
 * purpose: a Slate change that fixes it turns them red, and the DESIGN.md line
 * is then revisited.
 */
for (const keys of ["2dd", "Vjd"]) {
  test(`accepted limitation: ${keys} from the first line leaves an empty heading above the list (#158)`, async ({
    page,
  }) => {
    await page.keyboard.type(keys);
    await expect.poll(() => slateDoc(page)).toEqual(["h1:", "li:first item", "li:second item", "last line"]);
  });
}

/**
 * `u` writes the deleted lines back into the empty heading Slate left, so
 * they come back as headings: the text is restored, the first line's kind and
 * bold are not (DESIGN.md, the #158 line under "Accepted limitations").
 */
test("accepted limitation: u after Vjd from the first line restores the text; the first line comes back a heading without its bold (#158)", async ({
  page,
}) => {
  await page.keyboard.type("Vjd");
  await expect.poll(() => slateDoc(page)).toEqual(["h1:", "li:first item", "li:second item", "last line"]);
  await page.keyboard.type("u");
  await expect.poll(() => modelText(page)).toEqual(ORIGINAL);
  await expect
    .poll(() => slateDoc(page))
    .toEqual(["h1:the quick brown fox", "h1:a heading", "li:first item", "li:second item", "last line"]);
});

/** The same range deleted by Slate alone: the page reloaded and never Activated, a real Backspace. */
test("accepted limitation: Backspace over the first two lines, VimText inert, leaves the same empty heading (#158)", async ({
  page,
}) => {
  await page.reload();
  await ready(page);
  await page.locator(HOST).focus();
  await page.evaluate(() => {
    const host = document.getElementById("editor")!;
    const first = host.querySelector("[data-slate-string]")!.firstChild!;
    const item = host.querySelector("li [data-slate-string]")!.firstChild!;
    document.getSelection()!.setBaseAndExtent(first, 0, item, 0);
  });
  await expect
    .poll(() => modelSelection(page))
    .toEqual({ anchor: { path: [0, 0], offset: 0 }, focus: { path: [2, 0, 0], offset: 0 } });
  await page.keyboard.press("Backspace");
  await expect.poll(() => slateDoc(page)).toEqual(["h1:", "li:first item", "li:second item", "last line"]);
  expect(await statusText(page)).toBe("");
});

/**
 * `J` is a boundary delete Slate takes over, then the joining space: in the
 * spike, with no task between the two steps, the space went to DOM Slate had
 * not re-rendered yet, which duplicated the joined line and threw a React
 * `removeChild` error (`ContentEditableField.pause`).
 */
test("J joins Slate's blocks and a Visual delete across lines merges them; a real keystroke after each keeps them", async ({
  page,
}) => {
  await page.keyboard.type("J");
  await expect
    .poll(() => modelText(page))
    .toEqual(["the quick brown fox a heading", "first item", "second item", "last line"]);
  await typeAfter(page, ",");
  await expect.poll(async () => (await modelText(page))[0]).toBe("the quick brown fox, a heading");
  // From `item` on the second item to the `n` under it on the last line, inclusive.
  await page.keyboard.type("Gkwvjd");
  await expect.poll(async () => (await modelText(page)).slice(1)).toEqual(["first item", "second e"]);
  await typeAfter(page, "Y");
  await expect
    .poll(() => modelText(page))
    .toEqual(["the quick brown fox, a heading", "first item", "second Ye"]);
});

test("o and linewise p open a new block below; r<CR> splits a line without losing text", async ({ page }) => {
  await page.keyboard.type("o");
  await page.keyboard.type("new para");
  await page.keyboard.press("Escape");
  await expect.poll(() => modelText(page)).toEqual(["the quick brown fox", "new para", ...ORIGINAL.slice(1)]);
  await typeAfter(page, "!");
  await expect.poll(async () => (await modelText(page))[1]).toBe("new par!a");
  await page.keyboard.type("ggyyGp");
  await expect
    .poll(async () => (await modelText(page)).slice(5))
    .toEqual(["last line", "the quick brown fox"]);
  await typeAfter(page, ">");
  await expect.poll(async () => (await modelText(page))[6]).toBe(">the quick brown fox");
  await page.keyboard.type("ggwwr\n");
  await expect
    .poll(async () => (await modelText(page)).slice(0, 3))
    .toEqual(["the quick ", "rown fox", "new par!a"]);
  await typeAfter(page, "B");
  await expect
    .poll(async () => (await modelText(page)).slice(0, 3))
    .toEqual(["the quick ", "Brown fox", "new par!a"]);
});

/**
 * An edit at the start of two blocks is two edits, one in each block (#149).
 * Written as one, from the first block's start to the second's, Slate would
 * keep the break between them (its `unhangRange` ends such a range at the
 * first block's end) and the write's own break would add a block.
 */
test("Vj> indents both blocks, each keeping its kind (#149)", async ({ page }) => {
  await page.keyboard.type("Vj>");
  await expect
    .poll(() => slateDoc(page))
    .toEqual([
      "  the <b>quick brown</b> fox",
      "h1:  a heading",
      "li:first item",
      "li:second item",
      "last line",
    ]);
});

test("a blockwise Insert at the start of two blocks goes in at the start of each (#149)", async ({
  page,
}) => {
  await page.keyboard.press("Control+v");
  await page.keyboard.type("jIab");
  await page.keyboard.press("Escape");
  await expect
    .poll(() => slateDoc(page))
    .toEqual([
      "abthe <b>quick brown</b> fox",
      "h1:aba heading",
      "li:first item",
      "li:second item",
      "last line",
    ]);
});

/**
 * Writes back to back: a count, `.` and a macro typed as fast as Playwright
 * types make each write follow the one before with no key's worth of time
 * between them, and a macro that edits two lines makes one write of two
 * spans. Slate ignores `selectionchange` for a while after it renders, so
 * each span waits before it selects (`WRITE_GAP_MS` in ContentEditableField).
 */
test("3x then . and a macro that edits two lines land every write", async ({ page }) => {
  await page.keyboard.type("3x.");
  await expect.poll(async () => (await modelText(page))[0]).toBe("ick brown fox");
  await typeAfter(page, "Q");
  await expect.poll(async () => (await modelText(page))[0]).toBe("Qick brown fox");
  await page.keyboard.type("jqaxjxkq");
  await expect.poll(async () => (await modelText(page)).slice(1, 3)).toEqual([" heading", "irst item"]);
  await page.keyboard.type("@a");
  await expect.poll(async () => (await modelText(page)).slice(1, 3)).toEqual(["heading", "rst item"]);
  await page.keyboard.type("jdd.");
  await expect.poll(() => modelText(page)).toEqual(["Qick brown fox", "heading", "last line"]);
  await typeAfter(page, "Z");
  await expect.poll(() => modelText(page)).toEqual(["Qick brown fox", "heading", "Zlast line"]);
});

test("Slate's own history has entries for VimText's writes, and its undo restores the text", async ({
  page,
}) => {
  await page.keyboard.type("wx");
  await page.keyboard.type("jdd");
  await page.keyboard.type("o");
  await page.keyboard.type("new");
  await page.keyboard.press("Escape");
  await expect
    .poll(() => modelText(page))
    .toEqual(["the uick brown fox", "first item", "new", "second item", "last line"]);
  expect(await slateUndos(page)).toBeGreaterThan(0);
  await page.evaluate(() => (window as unknown as { slateUndoAll(): void }).slateUndoAll());
  await expect.poll(() => modelText(page)).toEqual(ORIGINAL);
});

test("u and Ctrl-r restore Slate's text", async ({ page }) => {
  await page.keyboard.type("wx");
  await page.keyboard.type("jdd");
  await page.keyboard.type("Gdd");
  await expect.poll(() => modelText(page)).toEqual(["the uick brown fox", "first item", "second item"]);
  const edited = await modelText(page);
  await page.keyboard.type("uuu");
  await expect.poll(() => modelText(page)).toEqual(ORIGINAL);
  await page.keyboard.press("Control+r");
  await page.keyboard.press("Control+r");
  await page.keyboard.press("Control+r");
  await expect.poll(() => modelText(page)).toEqual(edited);
  await page.keyboard.type("u");
  await expect.poll(() => modelText(page)).toEqual(["the uick brown fox", ...ORIGINAL.slice(2)]);
  await page.keyboard.type("G");
  await typeAfter(page, "Z");
  await expect.poll(async () => (await modelText(page))[3]).toBe("Zlast line");
});

/**
 * Why a write's deletion is offered as `deleteContentBackward` (ADR 0008):
 * Slate cancels a synthetic `deleteContent` and does nothing, so offered that,
 * a delete would be dropped (docs/engine-seams.md, "deleteContent is
 * dropped"). A bare-page probe on the fixture, no VimText key involved.
 */
test("Slate cancels a synthetic deleteContent and does nothing; deleteContentBackward deletes", async ({
  page,
}) => {
  const offer = (inputType: string) =>
    page.evaluate(async (type) => {
      const host = document.getElementById("editor")!;
      // `last line`, Slate's text node inside its <span data-slate-string>.
      const text = host.querySelector("p:last-child [data-slate-string]")!.firstChild!;
      document.getSelection()!.setBaseAndExtent(text, 0, text, 5);
      document.dispatchEvent(new Event("selectionchange"));
      // Slate takes the selection on its throttled handler.
      await new Promise((r) => setTimeout(r, 150));
      const range = new StaticRange({
        startContainer: text,
        startOffset: 0,
        endContainer: text,
        endOffset: 5,
      });
      const event = new InputEvent("beforeinput", {
        inputType: type,
        bubbles: true,
        cancelable: true,
        composed: true,
        targetRanges: [range],
      });
      host.dispatchEvent(event);
      await new Promise((r) => setTimeout(r, 50));
      return event.defaultPrevented;
    }, inputType);
  expect(await offer("deleteContent")).toBe(true);
  expect((await modelText(page))[4]).toBe("last line");
  expect(await offer("deleteContentBackward")).toBe(true);
  await expect.poll(async () => (await modelText(page))[4]).toBe("line");
});

test("Esc in the command line leaves the Cursor where it was (#88)", async ({ page }) => {
  await page.keyboard.press("w");
  await page.keyboard.press(":");
  await expect.poll(() => statusText(page)).toContain(":");
  await page.keyboard.press("Escape");
  await expect.poll(() => statusText(page)).toContain("NORMAL");
  await page.keyboard.press("x");
  await expect.poll(async () => (await modelText(page))[0]).toBe("the uick brown fox");
});

// A command line whose Enter ends in a notice leaves the editor focused (#90).
for (const { line, notice } of noticeLines) {
  test(`Enter on ${line} shows its notice and leaves the Cursor where it was (#90)`, async ({ page }) => {
    await page.keyboard.press("w");
    await submitForNotice(page, line, notice);
    await expect(page.locator(HOST)).toBeFocused();
    await page.keyboard.press("x");
    await expect.poll(async () => (await modelText(page))[0]).toBe("the uick brown fox");
  });
}

// `:wq` blurs a host its `:w` notice has just given focus back to (#90), as `:q` does.
test(":wq leaves the editor blurred behind its notice, a caret for its selection and its text unchanged (#90)", async ({
  page,
}) => {
  const before = await modelText(page);
  await page.keyboard.press("l");
  await submitForNotice(page, ":wq", "nothing to write");
  await expect(page.locator(HOST)).not.toBeFocused();
  await expect.poll(() => page.evaluate(() => document.getSelection()!.isCollapsed)).toBe(true);
  expect(await modelText(page)).toEqual(before);
  await expect.poll(() => statusText(page), { timeout: 5000 }).toBe("");
});
