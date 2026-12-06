import type { Frame, Page } from "@playwright/test";
import { decodePng } from "../png";
import {
  test,
  expect,
  ready,
  activateAtStart,
  brightness,
  extensionId,
  openOptions,
  statusText,
  type Box,
} from "./extension";
import { focusMonaco, openMonaco } from "./monaco";

/**
 * The Status Line Style (GLOSSARY.md, #164) on the built extension. What each
 * style shows in each state is covered cell by cell in
 * `tests/unit/status-line-style.test.ts`; here, what only Chromium painting the
 * real extension shows: the badge's place and pixels and its fade (rule 14),
 * the default for an install with no style stored, a change from the Options
 * page reaching an active Field, and the badge where the Status Line is hosted
 * differently (an iframe, the top layer, a Monaco Field).
 */

test.use({ statusLineStyle: "compact" });

/**
 * A pixel of the badge's background: #1f2430 at 92% over a white Field paints
 * about (49, 54, 65). A text's antialiased edges, grey on white or tinted
 * over the page's selection highlight, come near that colour here and there,
 * never in a solid run.
 */
function isBadgePixel([r, g, b]: readonly number[]): boolean {
  // Blue-tinted as the badge is: the grey edges of black text are not.
  return Math.abs(r! - 49) <= 12 && Math.abs(g! - 54) <= 12 && Math.abs(b! - 65) <= 12 && b! - r! >= 10;
}

/** A row or column of the badge holds at least this many of its pixels; a stray match does not. */
const RUN = 8;

/** The box of the Field at `selector` in `where`, a page or one of its frames, in the page's viewport. */
async function fieldBox(where: Page | Frame, selector: string): Promise<Box> {
  const box = (await where.locator(selector).boundingBox())!;
  return { left: box.x, top: box.y, width: box.width, height: box.height };
}

/**
 * The box of the badge's pixels inside `area` (viewport px), null when none is
 * painted there: the badge read from what Chromium paints, not from the host.
 */
async function paintedBadge(page: Page, area: Box): Promise<Box | null> {
  const clip = {
    x: Math.round(area.left),
    y: Math.round(area.top),
    width: Math.round(area.width),
    height: Math.round(area.height),
  };
  const png = decodePng(await page.screenshot({ clip, animations: "disabled" }));
  const rows = new Array<number>(png.height).fill(0);
  const cols = new Array<number>(png.width).fill(0);
  for (let y = 0; y < png.height; y++)
    for (let x = 0; x < png.width; x++) {
      if (!isBadgePixel(png.at(x, y))) continue;
      rows[y]!++;
      cols[x]!++;
    }
  const solid = (counts: number[]) => counts.flatMap((n, i) => (n >= RUN ? [i] : []));
  const [ys, xs] = [solid(rows), solid(cols)];
  if (!ys.length || !xs.length) return null;
  const [left, right, top, bottom] = [xs[0]!, xs.at(-1)!, ys[0]!, ys.at(-1)!];
  return { left: clip.x + left, top: clip.y + top, width: right - left + 1, height: bottom - top + 1 };
}

/** Polls until the Field shows a painted badge, and returns its box. */
async function badgeIn(page: Page, selector: string, where: Page | Frame = page): Promise<Box> {
  const field = await fieldBox(where, selector);
  await expect.poll(async () => (await paintedBadge(page, field)) !== null).toBe(true);
  return (await paintedBadge(page, field))!;
}

/** The local name of what the mouse would hit at the centre of `box`. */
function hitAtCentre(page: Page, box: Box): Promise<string | undefined> {
  return page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.localName, {
    x: box.left + box.width / 2,
    y: box.top + box.height / 2,
  });
}

/** The strip's place: just below the Field, where Compact paints nothing while it shows a badge. */
function belowField(field: Box): Box {
  return { left: field.left + 4, top: field.top + field.height + 2, width: 60, height: 12 };
}

const PLACEMENTS = [
  { name: "a textarea", page: "/textarea.html", selector: "#ta", singleLine: false },
  { name: "a Single-line Field", page: "/single-line.html", selector: "#in", singleLine: true },
  { name: "a contenteditable Field", page: "/contenteditable.html", selector: "#ce", singleLine: false },
  {
    name: "a textarea inside an open shadow root",
    page: "/textarea.html",
    selector: "#sta",
    singleLine: false,
  },
];

for (const p of PLACEMENTS) {
  test(`Compact on ${p.name}: the badge is painted inside the Field's bottom-right corner, catches no mouse, and nothing is painted below the Field`, async ({
    page,
  }) => {
    await page.goto(p.page);
    await ready(page);
    await activateAtStart(page, p.selector);
    expect(await statusText(page)).toBe("NORMAL");
    const field = await fieldBox(page, p.selector);
    const badge = await badgeIn(page, p.selector);
    const right = field.left + field.width - (badge.left + badge.width);
    if (p.singleLine) {
      // At the right end, centred top to bottom.
      expect(right).toBeGreaterThanOrEqual(8);
      expect(right).toBeLessThanOrEqual(13);
      const centre = (y: Box) => y.top + y.height / 2;
      expect(Math.abs(centre(badge) - centre(field))).toBeLessThanOrEqual(2);
    } else {
      const bottom = field.top + field.height - (badge.top + badge.height);
      expect(right).toBeGreaterThanOrEqual(6);
      expect(right).toBeLessThanOrEqual(11);
      expect(bottom).toBeGreaterThanOrEqual(6);
      expect(bottom).toBeLessThanOrEqual(11);
    }
    expect(badge.width).toBeGreaterThan(30);
    expect(await hitAtCentre(page, badge)).not.toBe("vimtext-status");
    expect(await brightness(page, belowField(field))).toBeGreaterThan(200);

    // Insert: nothing at all.
    await page.keyboard.type("i");
    await expect.poll(() => statusText(page)).toBe("");
    await expect.poll(() => paintedBadge(page, field)).toBeNull();
    expect(await brightness(page, belowField(field))).toBeGreaterThan(200);
  });
}

test("Compact: pending keys widen the badge into the strip below the Field, and Esc brings the badge back", async ({
  page,
}) => {
  await page.goto("/textarea.html");
  await ready(page);
  await activateAtStart(page, "#ta");
  const field = await fieldBox(page, "#ta");
  await badgeIn(page, "#ta");
  await page.keyboard.type("d2");
  await expect.poll(() => statusText(page)).toBe("--NORMAL--d2");
  await expect.poll(() => paintedBadge(page, field)).toBeNull();
  // The strip's dark bar between its letters.
  expect(
    await brightness(page, { left: field.left + 2, top: field.top + field.height + 2, width: 4, height: 8 }),
  ).toBeLessThan(60);
  await page.keyboard.press("Escape");
  await expect.poll(() => statusText(page)).toBe("NORMAL");
  await badgeIn(page, "#ta");
});

test("the badge fades while the mouse is over it, and comes back once the mouse leaves", async ({ page }) => {
  await page.goto("/textarea.html");
  await ready(page);
  await activateAtStart(page, "#ta");
  const field = await fieldBox(page, "#ta");
  const badge = await badgeIn(page, "#ta");
  const covered = await brightness(page, badge);
  await page.mouse.move(badge.left + badge.width / 2, badge.top + badge.height / 2);
  // Faded to a trace: no pixel of the badge's colour, and the white Field beneath shows through.
  await expect.poll(() => paintedBadge(page, field)).toBeNull();
  expect(await brightness(page, badge)).toBeGreaterThan(covered + 100);
  await page.mouse.move(field.left + 20, field.top + 20);
  await expect.poll(() => paintedBadge(page, field)).not.toBeNull();
});

test("the badge fades while the Cursor is under it: a Single-line Field's text runs to its right end", async ({
  page,
}) => {
  await page.goto("/single-line.html");
  await ready(page);
  await page.locator("#in").evaluate((el: HTMLInputElement) => (el.value = "x".repeat(80)));
  await activateAtStart(page, "#in");
  const field = await fieldBox(page, "#in");
  await badgeIn(page, "#in");
  await page.keyboard.type("$");
  await expect.poll(() => paintedBadge(page, field)).toBeNull();
  await page.keyboard.type("0");
  await expect.poll(() => paintedBadge(page, field)).not.toBeNull();
});

test("the recording badge fades while the caret typed in Insert runs under it, with no key of VimText's between", async ({
  page,
}) => {
  await page.goto("/textarea.html");
  await ready(page);
  // Empty lines to the textarea's last visible one, and how many characters fill a line.
  const perLine = await page.locator("#ta").evaluate((el: HTMLTextAreaElement) => {
    el.value = "x";
    const one = el.scrollHeight;
    let n = 1;
    while (el.scrollHeight === one) el.value = "x".repeat(++n);
    const lines = Math.floor(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight));
    el.value = "\n".repeat(lines - 1);
    return n - 1;
  });
  await activateAtStart(page, "#ta");
  const field = await fieldBox(page, "#ta");
  await page.keyboard.type("Gqqa");
  await expect.poll(() => statusText(page)).toBe("● REC @q");
  await badgeIn(page, "#ta");
  // Typed into the last line, the caret ends a few characters short of the right edge: under the badge.
  await page.keyboard.type("x".repeat(perLine - 3));
  await expect.poll(() => paintedBadge(page, field)).toBeNull();
});

test("the badge fades while the Cursor is under it: a textarea's last line, scrolled into view, runs under the badge", async ({
  page,
}) => {
  await page.goto("/textarea.html");
  await ready(page);
  // More lines than the textarea shows, each filling its width: G$ scrolls the last into view
  // at the bottom, and its last character ends at the right edge.
  await page.locator("#ta").evaluate((el: HTMLTextAreaElement) => {
    el.value = "x";
    const one = el.scrollHeight;
    let n = 1;
    while (el.scrollHeight === one) el.value = "x".repeat(++n);
    el.value = Array.from({ length: 30 }, () => "x".repeat(n - 1)).join("\n");
  });
  await activateAtStart(page, "#ta");
  const field = await fieldBox(page, "#ta");
  await badgeIn(page, "#ta");
  await page.keyboard.type("G$");
  await expect.poll(() => paintedBadge(page, field)).toBeNull();
  await page.keyboard.type("gg");
  await expect.poll(() => paintedBadge(page, field)).not.toBeNull();
});

test("the badge fades while the Cursor is under it: a contenteditable Field's last line runs under the badge", async ({
  page,
}) => {
  await page.goto("/contenteditable.html");
  await ready(page);
  // Three whole lines of x, broken anywhere: the last x ends the last line at the Field's right edge.
  await page.locator("#ce").evaluate((el) => {
    el.style.wordBreak = "break-all";
    el.textContent = "x";
    const oneLine = el.getBoundingClientRect().height;
    let n = 1;
    while (el.getBoundingClientRect().height === oneLine) el.textContent = "x".repeat(++n);
    el.textContent = "x".repeat(3 * (n - 1));
  });
  await activateAtStart(page, "#ce");
  const field = await fieldBox(page, "#ce");
  await badgeIn(page, "#ce");
  // The last character of a text that fills the Field ends at its bottom right.
  await page.keyboard.type("$");
  await expect.poll(() => paintedBadge(page, field)).toBeNull();
  await page.keyboard.type("0");
  await expect.poll(() => paintedBadge(page, field)).not.toBeNull();
});

test.describe("a fresh install, with no style stored", () => {
  test.use({ statusLineStyle: null });

  test("shows Compact: the badge in Normal, nothing in Insert", async ({ page }) => {
    await page.goto("/textarea.html");
    await ready(page);
    await activateAtStart(page, "#ta");
    expect(await statusText(page)).toBe("NORMAL");
    await page.keyboard.type("i");
    await expect.poll(() => statusText(page)).toBe("");
  });

  test("reads settings stored before the style existed as Compact", async ({ page, context }) => {
    const options = await context.newPage();
    await openOptions(options);
    // What 0.4.3 stored: no key for the style.
    await options.evaluate(() =>
      chrome.storage.sync.set({
        settings: {
          enabled: true,
          sites: {},
          vimrc: "",
          plugins: { surround: false, targets: false },
          monacoField: true,
        },
      }),
    );
    await options.reload();
    await ready(options);
    await expect(options.locator('input[name="status-line-style"][value="compact"]')).toBeChecked();
    await options.close();
    await page.goto("/textarea.html");
    await ready(page);
    await activateAtStart(page, "#ta");
    expect(await statusText(page)).toBe("NORMAL");
  });
});

test("a style chosen on the Options page applies at once to a Field already active, in its Mode", async ({
  page,
  context,
}) => {
  await page.goto("/textarea.html");
  await ready(page);
  await activateAtStart(page, "#ta");
  await page.keyboard.type("v");
  await expect.poll(() => statusText(page)).toBe("VISUAL");
  const options = await context.newPage();
  await openOptions(options);
  await expect(options.locator('input[name="status-line-style"][value="compact"]')).toBeChecked();
  for (const [label, shown] of [
    ["Strip", "--VISUAL--"],
    ["Minimal", ""],
    ["Compact", "VISUAL"],
  ] as const) {
    await options
      .getByRole("radio", { name: label, exact: false })
      .and(options.locator(`[value="${label.toLowerCase()}"]`))
      .check();
    await page.bringToFront();
    await expect.poll(() => statusText(page)).toBe(shown);
    await options.bringToFront();
  }
  expect(options.url()).toBe(`chrome-extension://${extensionId}/options/options.html`);
});

test("Compact in a same-origin frame: the frame's own Status Line paints the badge inside the Field", async ({
  page,
}) => {
  await page.goto("/frames.html");
  await page.waitForLoadState("networkidle");
  const frame = page.frames().find((f) => f.url().endsWith("/single-line.html"))!;
  await ready(frame);
  await frame.locator("#in").focus();
  await page.keyboard.press("Escape");
  await expect.poll(() => statusText(frame)).toBe("NORMAL");
  const field = await fieldBox(frame, "#in");
  const badge = await badgeIn(page, "#in", frame);
  expect(field.left + field.width - (badge.left + badge.width)).toBeLessThanOrEqual(13);
  await page.keyboard.type("i");
  await expect.poll(() => statusText(frame)).toBe("");
  await expect.poll(() => paintedBadge(page, field)).toBeNull();
});

test("Compact in the top layer: the badge is painted over an open modal dialog's textarea", async ({
  page,
}) => {
  await page.goto("/top-layer.html?open=dialog");
  await ready(page);
  await activateAtStart(page, "#dialog-ta");
  expect(await statusText(page)).toBe("NORMAL");
  await badgeIn(page, "#dialog-ta");
});

test("Compact on a Monaco Field: the badge is painted inside the editor's bottom-right corner in Normal, nothing in Insert", async ({
  page,
}) => {
  await openMonaco(page);
  await focusMonaco(page);
  await page.keyboard.press("Escape");
  await expect.poll(() => statusText(page)).toBe("NORMAL");
  // A Monaco Field's box is the editor's, not its one-line input's (`boxElement`).
  const field = await fieldBox(page, ".monaco-editor");
  const badge = await badgeIn(page, ".monaco-editor");
  const right = field.left + field.width - (badge.left + badge.width);
  const bottom = field.top + field.height - (badge.top + badge.height);
  expect(right).toBeLessThanOrEqual(11);
  expect(bottom).toBeLessThanOrEqual(11);
  await page.keyboard.type("i");
  await expect.poll(() => statusText(page)).toBe("");
  await expect.poll(() => paintedBadge(page, field)).toBeNull();
});
