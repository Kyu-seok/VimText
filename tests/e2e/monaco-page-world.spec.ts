import type { Page } from "@playwright/test";
import { test, expect, ready, statusText } from "./extension";
import { setMonacoSetting } from "./monaco";

// VimText's page-world script runs in every page's own world (ADR 0010). On a
// page it has no business with it must be inert: the one listener it adds is
// for VimText's own request event, and it reads nothing of the page, not even
// whether `window.monaco` exists, until the content script asks. Observed from
// the page's side, on a page with no script of its own: the listeners added in
// the page's world by a script of the extension (Playwright adds its own
// there), and every read of `window.monaco`.

interface Probe {
  listeners: string[];
  monacoReads: number;
}

/** A page with no script, a textarea, and Monaco's input markup with no Monaco behind it. */
async function openProbedPage(page: Page): Promise<void> {
  // Before any script of the document, VimText's page-world script included.
  await page.addInitScript(() => {
    const probe: Probe = { listeners: [], monacoReads: 0 };
    const add = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (this: EventTarget, ...args) {
      if (new Error().stack?.includes("chrome-extension://")) probe.listeners.push(args[0]);
      return add.apply(this, args);
    };
    Object.defineProperty(window, "monaco", {
      configurable: true,
      get() {
        probe.monacoReads++;
        return undefined;
      },
    });
    Object.assign(window, { probe });
  });
  await page.route("**/no-script.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><textarea id="ta">hello</textarea><div class="monaco-editor"><textarea class="inputarea"></textarea></div>',
    }),
  );
  await page.goto("/no-script.html");
  await ready(page);
}

const probe = (page: Page) => page.evaluate(() => (window as unknown as { probe: Probe }).probe);

for (const setting of [false, true]) {
  test(`setting ${setting ? "on" : "off"}: with VimText used on a textarea, the page-world script has added its one listener and read nothing`, async ({
    page,
    context,
  }) => {
    await setMonacoSetting(context, setting);
    await openProbedPage(page);
    await page.locator("#ta").focus();
    await page.keyboard.press("Escape");
    await expect.poll(() => statusText(page)).toContain("NORMAL");
    await page.keyboard.type("x");
    await expect(page.locator("#ta")).toHaveValue("ello");
    expect(await probe(page)).toEqual({ listeners: ["vimtext:monaco:request"], monacoReads: 0 });
  });
}

test("setting off: focus and keys on Monaco's input ask the page world nothing", async ({
  page,
  context,
}) => {
  await setMonacoSetting(context, false);
  await openProbedPage(page);
  await page.locator(".inputarea").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.type("x");
  await expect(page.locator(".inputarea")).toHaveValue("x");
  expect(await probe(page)).toEqual({ listeners: ["vimtext:monaco:request"], monacoReads: 0 });
});

test("setting on: focus on Monaco's input is the ask, and only then is window.monaco read", async ({
  page,
  context,
}) => {
  await setMonacoSetting(context, true);
  await openProbedPage(page);
  expect((await probe(page)).monacoReads).toBe(0);
  await page.locator(".inputarea").focus();
  await page.keyboard.press("Escape");
  const after = await probe(page);
  expect(after.monacoReads).toBeGreaterThan(0);
  expect(after.listeners).toEqual(["vimtext:monaco:request"]);
  // No Monaco behind the markup: not a Field.
  expect(await statusText(page)).toBe("");
});

// The one global the page-world script changes on every page (ADR 0011):
// `window.MonacoEnvironment`, Monaco's own environment object, which Monaco
// reads as its API module evaluates and puts its API on `window.monaco` when
// `globalAPI` is true. What a page reads of it after its own script ran, on a
// page with no Monaco, and that no script of the page throws. A function reads
// as "function".
test.describe("the page's MonacoEnvironment", () => {
  const cases = [
    { page: "sets none", script: "", reads: undefined },
    {
      page: "sets one only where none is set, with ||=",
      script: "self.MonacoEnvironment ||= { getWorker() {} };",
      reads: { getWorker: "function", globalAPI: true },
    },
    {
      page: "sets one only where none is set, with if (!...)",
      script: "if (!self.MonacoEnvironment) self.MonacoEnvironment = { getWorker() {} };",
      reads: { getWorker: "function", globalAPI: true },
    },
    {
      page: "assigns one without globalAPI",
      script: "window.MonacoEnvironment = { baseUrl: 'x' };",
      reads: { baseUrl: "x", globalAPI: true },
    },
    {
      page: "declares one with var in a classic script",
      script: "var MonacoEnvironment = { baseUrl: 'x' };",
      reads: { baseUrl: "x", globalAPI: true },
    },
    {
      page: "assigns one with globalAPI false",
      script: "window.MonacoEnvironment = { baseUrl: 'x', globalAPI: false };",
      reads: { baseUrl: "x", globalAPI: false },
    },
    {
      page: "defines the property itself",
      script:
        "Object.defineProperty(window, 'MonacoEnvironment', { value: { baseUrl: 'x' }, writable: true, configurable: true });",
      reads: { baseUrl: "x" },
    },
    {
      page: "declares a let of that name at a script's top level",
      script: "let MonacoEnvironment = { baseUrl: 'x' };",
      reads: undefined,
    },
  ];
  for (const { page: what, script, reads } of cases) {
    test(`a page that ${what} reads ${JSON.stringify(reads)}`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.route("**/environment.html", (route) =>
        route.fulfill({ contentType: "text/html", body: `<!doctype html><script>${script}</script>` }),
      );
      await page.goto("/environment.html");
      await ready(page);
      expect(
        await page.evaluate(() => {
          const environment = (window as { MonacoEnvironment?: unknown }).MonacoEnvironment;
          if (environment === undefined) return undefined;
          return JSON.parse(
            JSON.stringify(environment, (_, value: unknown) =>
              typeof value === "function" ? "function" : value,
            ),
          );
        }),
      ).toEqual(reads);
      expect(errors).toEqual([]);
    });
  }
});
