import { test, expect, statusText, ready, activateAtStart } from "./extension";

/**
 * A Ctrl key the engine does not bind is the page's (DESIGN.md "Key Policy"
 * row 3), and the page's answer can move the caret: macOS's own Ctrl-A puts it
 * at the line's start. The Field is read once that answer has landed, as the
 * next key would read it, so a Visual selection the answer collapsed ends at
 * once (#148). The page's answer here is its own listener's, the same on every
 * platform: Linux's Ctrl-A in a textarea selects all instead.
 */

const CASES = [
  { name: "a textarea", url: "/textarea.html", field: "#ta" },
  { name: "a Single-line Field", url: "/textarea.html", field: "#in" },
  { name: "a textarea inside an open shadow root", url: "/textarea.html", field: "#sta" },
  { name: "a contenteditable Field", url: "/contenteditable.html", field: "#ce" },
];

for (const c of CASES) {
  test(`on ${c.name}, g Ctrl-A in Visual, which the engine does not bind, ends Visual where the page's answer leaves a caret (#148)`, async ({
    page,
  }) => {
    await page.goto(c.url);
    await ready(page);
    await activateAtStart(page, c.field);
    await page.evaluate(() => {
      document.addEventListener("keydown", (e) => {
        if (!e.ctrlKey || e.key !== "a") return;
        e.preventDefault();
        const el = e.composedPath()[0];
        if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) el.setSelectionRange(0, 0);
        else if (el instanceof HTMLElement) el.ownerDocument.getSelection()!.collapse(el, 0);
        document.querySelector("#log")!.append("page-ctrl-a\n");
      });
    });
    await page.keyboard.type("vlg");
    await expect.poll(() => statusText(page)).toContain("VISUAL");
    await page.keyboard.press("Control+a");
    await expect(page.locator("#log")).toContainText("page-ctrl-a");
    await expect.poll(() => statusText(page)).toContain("NORMAL");
  });
}

test("on a textarea, a Ctrl key the engine does not bind in Normal is the page's, and a selection its answer makes is Visual at once (#148)", async ({
  page,
}) => {
  await page.goto("/textarea.html");
  await ready(page);
  await activateAtStart(page, "#ta");
  await page.evaluate(() => {
    document.addEventListener("keydown", (e) => {
      if (!e.ctrlKey || e.key !== "g") return;
      e.preventDefault();
      (document.querySelector("#ta") as HTMLTextAreaElement).setSelectionRange(4, 9);
      document.querySelector("#log")!.append("page-ctrl-g\n");
    });
  });
  await page.keyboard.press("Control+g");
  await expect(page.locator("#log")).toContainText("page-ctrl-g");
  await expect.poll(() => statusText(page)).toContain("VISUAL");
});
