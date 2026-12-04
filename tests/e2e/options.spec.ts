import type { BrowserContext } from "@playwright/test";
import {
  test,
  expect,
  extensionId,
  openOptions,
  ready,
  setPlugin,
  setSettings,
  holdStorageReads,
  releaseStorageReads,
  storedSettings,
} from "./extension";

const optionsUrl = `chrome-extension://${extensionId}/options/options.html`;

// The options page runs a saved vimrc through the engine and lists the lines
// that fail under the text box (DESIGN.md "Settings"); a clean save lists nothing.

test("saving a vimrc with a bad line lists that line and the engine's error; a clean save lists nothing", async ({
  page,
}) => {
  await openOptions(page);
  const errors = page.locator("#vimrc-errors li");
  await page.locator("#vimrc").fill("nnoremap Y y$\nnotacommand foo");
  await page.locator("#save-vimrc").click();
  await expect(page.locator("#vimrc-status")).toContainText("Saved");
  await expect(errors).toHaveCount(1);
  await expect(errors.first()).toContainText("line 2");
  await expect(errors.first()).toContainText('Not an editor command ":notacommand foo"');

  await page.locator("#vimrc").fill("nnoremap Y y$");
  await page.locator("#save-vimrc").click();
  await expect(page.locator("#vimrc-status")).toContainText("Saved");
  await expect(errors).toHaveCount(0);
});

test("a saved vimrc with a bad line shows its error on the next open of the options page", async ({
  page,
}) => {
  await openOptions(page);
  await page.locator("#vimrc").fill("set nosuchoption");
  await page.locator("#save-vimrc").click();
  await expect(page.locator("#vimrc-status")).toContainText("Saved");
  await page.reload();
  await ready(page);
  await expect(page.locator("#vimrc")).toHaveValue("set nosuchoption");
  await expect(page.locator("#vimrc-errors li")).toHaveCount(1);
  await expect(page.locator("#vimrc-errors li").first()).toContainText("Unknown option: suchoption");
});

// The Monaco Field's setting (ADR 0010, ADR 0011): one checkbox, on until the
// person switches it off, also for an install that stored it off while it
// shipped off.

test.describe("the Monaco code editors checkbox", () => {
  test("is on for a fresh profile, with the note about the site's own Vim mode", async ({ page }) => {
    await openOptions(page);
    await expect(page.getByLabel("Vim in Monaco code editors")).toBeChecked();
    await expect(page.locator("#monaco-field-note")).toContainText("turn off the site's own Vim setting");
  });

  test("is on for settings stored before it existed, and the other settings are kept", async ({ page }) => {
    await openOptions(page);
    // What 0.4.3 stored: no key for it.
    await page.evaluate(() =>
      chrome.storage.sync.set({
        settings: {
          enabled: true,
          sites: {},
          vimrc: "nnoremap Y y$",
          plugins: { surround: true, targets: false },
        },
      }),
    );
    await page.reload();
    await ready(page);
    await expect(page.locator("#vimrc")).toHaveValue("nnoremap Y y$");
    await expect(page.locator("#plugin-surround")).toBeChecked();
    await expect(page.getByLabel("Vim in Monaco code editors")).toBeChecked();
  });

  test("is on for an install that stored it off while it shipped off", async ({ page }) => {
    await openOptions(page);
    // What an install stored with the checkbox off, before 0.5 (ADR 0010).
    await page.evaluate(() =>
      chrome.storage.sync.set({
        settings: {
          enabled: true,
          sites: {},
          vimrc: "",
          plugins: { surround: false, targets: false },
          monaco: false,
        },
      }),
    );
    await page.reload();
    await ready(page);
    await expect(page.getByLabel("Vim in Monaco code editors")).toBeChecked();
  });

  test("the monaco an install stored while it shipped off is gone after a save", async ({ page }) => {
    await openOptions(page);
    await page.evaluate(() =>
      chrome.storage.sync.set({
        settings: {
          enabled: true,
          sites: {},
          vimrc: "",
          plugins: { surround: false, targets: false },
          monaco: false,
        },
      }),
    );
    await page.reload();
    await ready(page);
    await page.getByLabel("Vim in Monaco code editors").uncheck();
    await expect.poll(async () => (await storedSettings(page))?.monacoField).toBe(false);
    expect(await storedSettings(page)).not.toHaveProperty("monaco");
  });

  test("switched off it is stored off and still off at the next open; switched on it is stored on", async ({
    page,
  }) => {
    await openOptions(page);
    const box = page.getByLabel("Vim in Monaco code editors");
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect.poll(async () => (await storedSettings(page))?.monacoField).toBe(false);
    await page.reload();
    await ready(page);
    await expect(box).not.toBeChecked();
    await box.check();
    await expect.poll(async () => (await storedSettings(page))?.monacoField).toBe(true);
  });
});

// Each change reads the stored settings, applies itself and writes them all back
// (#152). A second change made before the first is stored keeps the first.
test("two Plugin checkboxes ticked back to back are both stored", async ({ page }) => {
  await openOptions(page);
  // One script, so the second click comes before the first change's read lands.
  await page.evaluate(() => {
    document.getElementById("plugin-surround")!.click();
    document.getElementById("plugin-targets")!.click();
  });
  await expect
    .poll(async () => (await storedSettings(page))?.plugins)
    .toEqual({ surround: true, targets: true });
});

// The page reads the settings once as it opens; a person can act before that
// read lands, the more so on a loaded machine (#150). Its controls take no input
// until then, so the stored values the read returns overwrite nothing.
test.describe("before the options page has read the settings", () => {
  test.beforeEach(({ context }) => holdStorageReads(context));

  test("a Plugin checkbox is disabled until the read lands; ticked then, it is stored and stays ticked", async ({
    page,
  }) => {
    await page.goto(optionsUrl);
    await expect(page.locator("#plugin-surround")).toBeDisabled();
    await releaseStorageReads(page);
    // `check` waits for the checkbox to be enabled.
    await page.locator("#plugin-surround").check();
    await expect.poll(async () => (await storedSettings(page))?.plugins?.surround).toBe(true);
    await expect(page.locator("#plugin-surround")).toBeChecked();
  });

  test("the vimrc box is disabled until the read lands; a vimrc typed and saved then is stored", async ({
    page,
  }) => {
    await page.goto(optionsUrl);
    await expect(page.locator("#vimrc")).toBeDisabled();
    await releaseStorageReads(page);
    // `fill` waits for the text box to be enabled.
    await page.locator("#vimrc").fill("nnoremap Y y$");
    await page.locator("#save-vimrc").click();
    await expect(page.locator("#vimrc-status")).toContainText("Saved");
    expect((await storedSettings(page))?.vimrc).toBe("nnoremap Y y$");
  });
});

// A failed first read must not lock the person out of the setting they need to
// fix (#150): the controls take input and the page says the read failed.
test.describe("when the options page cannot render the stored settings", () => {
  test("a rejected read leaves the controls enabled and shows that the settings could not be read, until a save renders", async ({
    page,
    context,
  }) => {
    // Only the page's first read fails; the save's own read then succeeds.
    await context.addInitScript(() => {
      const sync = globalThis.chrome?.storage?.sync;
      if (!sync) return;
      const get = sync.get.bind(sync) as (...args: unknown[]) => Promise<unknown>;
      let failed = false;
      Object.assign(sync, {
        get: (...args: unknown[]) => {
          if (failed) return get(...args);
          failed = true;
          return Promise.reject(new Error("storage unavailable"));
        },
      });
    });
    await page.goto(optionsUrl);
    await expect(page.locator("#vimrc")).toBeEnabled();
    await expect(page.locator("#plugin-surround")).toBeEnabled();
    await expect(page.locator("#load-error")).toHaveText(
      "The stored settings could not be shown. Saving a setting here replaces them.",
    );
    await page.locator("#vimrc").fill("nnoremap Y y$");
    await page.locator("#save-vimrc").click();
    await expect(page.locator("#vimrc-status")).toContainText("Saved");
    await expect(page.locator("#load-error")).toBeHidden();
  });

  test("a stored vimrc that is not text leaves the controls enabled and shows that the settings could not be read", async ({
    page,
    context,
  }) => {
    await setSettings(context, {
      enabled: true,
      sites: {},
      vimrc: 42,
      plugins: { surround: false, targets: false },
    });
    await page.goto(optionsUrl);
    await expect(page.locator("#vimrc")).toBeEnabled();
    await expect(page.locator("#plugin-surround")).toBeEnabled();
    await expect(page.locator("#load-error")).toHaveText(
      "The stored settings could not be shown. Saving a setting here replaces them.",
    );
  });
});

// The page renders the stored settings on every change to them (`watchSettings`). A vimrc
// typed and not saved is the person's until they save it (#159): a change to another setting
// leaves it, and a vimrc saved elsewhere replaces only a box that holds no edit.
const typed = "nnoremap Y y$";
const savedElsewhere = "nnoremap Q q";

/** Saves `text` as the vimrc from a second options page, another context than the test's page. */
async function saveVimrcElsewhere(context: BrowserContext, text: string): Promise<void> {
  const other = await context.newPage();
  await openOptions(other);
  await other.locator("#vimrc").fill(text);
  await other.locator("#save-vimrc").click();
}

test.describe("a vimrc typed and not saved", () => {
  test("survives ticking a Plugin checkbox (#159)", async ({ page }) => {
    await openOptions(page);
    await page.locator("#vimrc").fill(typed);
    await page.locator("#plugin-surround").check();
    await expect.poll(async () => (await storedSettings(page))?.plugins?.surround).toBe(true);
    await expect(page.locator("#vimrc")).toHaveValue(typed);
    expect((await storedSettings(page))?.vimrc).toBe("");
  });

  test("survives switching the Monaco checkbox (#159)", async ({ page }) => {
    await openOptions(page);
    await page.locator("#vimrc").fill(typed);
    await page.getByLabel("Vim in Monaco code editors").uncheck();
    await expect.poll(async () => (await storedSettings(page))?.monacoField).toBe(false);
    await expect(page.locator("#vimrc")).toHaveValue(typed);
  });

  test("survives changing a Site Policy in the table (#159)", async ({ page, context }) => {
    await setSettings(context, {
      enabled: true,
      sites: { "https://example.com": "normal" },
      vimrc: "",
      plugins: { surround: false, targets: false },
    });
    await openOptions(page);
    await page.locator("#vimrc").fill(typed);
    // A person picks with the mouse, which focuses the select; `selectOption` alone does not.
    await page.locator("#sites select").focus();
    await page.locator("#sites select").selectOption("off");
    await expect
      .poll(async () => (await storedSettings(page))?.sites)
      .toEqual({ "https://example.com": "off" });
    await expect(page.locator("#vimrc")).toHaveValue(typed);
  });

  test("survives a Plugin ticked in another options page (#159)", async ({ page, context }) => {
    await openOptions(page);
    await page.locator("#vimrc").fill(typed);
    // The person moved on from the box before the other context's change.
    await page.locator("#vimrc").blur();
    await setPlugin(await context.newPage(), "surround", true);
    // Rendered: the page shows the other context's change.
    await expect(page.locator("#plugin-surround")).toBeChecked();
    await expect(page.locator("#vimrc")).toHaveValue(typed);
    await expect(page.locator("#vimrc-changed")).toBeHidden();
  });

  test("is kept when a vimrc is saved in another options page, which the page says (#159)", async ({
    page,
    context,
  }) => {
    await openOptions(page);
    await page.locator("#vimrc").fill(typed);
    await saveVimrcElsewhere(context, savedElsewhere);
    await expect.poll(async () => (await storedSettings(page))?.vimrc).toBe(savedElsewhere);
    await expect(page.locator("#vimrc-changed")).toBeVisible();
    await expect(page.locator("#vimrc-changed")).toContainText("saved elsewhere");
    await expect(page.locator("#vimrc")).toHaveValue(typed);

    // Saving stores the box's text over the other page's, and the notice goes.
    await page.locator("#save-vimrc").click();
    await expect.poll(async () => (await storedSettings(page))?.vimrc).toBe(typed);
    await expect(page.locator("#vimrc-changed")).toBeHidden();
  });

  test("typed on after Save is kept, and this page's save shows no notice when it renders before its write resolves (#159)", async ({
    page,
    context,
  }) => {
    // Holds this page's write twice, each until the test releases it: before it lands, so the
    // person types on after Save first; then before its promise resolves, so the page renders
    // the stored save (`watchSettings`) before the save's own `.then` runs.
    await context.addInitScript(() => {
      const sync = globalThis.chrome?.storage?.sync;
      if (!sync) return;
      const set = sync.set.bind(sync) as (...args: unknown[]) => Promise<void>;
      let releaseWrite!: () => void;
      const written = new Promise<void>((r) => (releaseWrite = r));
      let releaseReply!: () => void;
      const replied = new Promise<void>((r) => (releaseReply = r));
      Object.assign(globalThis, { releaseWrite, releaseReply });
      Object.assign(sync, {
        set: async (...args: unknown[]) => {
          await written;
          await set(...args);
          await replied;
        },
      });
    });
    // A bad line, so the page's render of the stored save shows: it lists the line.
    const saved = `${typed}\nnotacommand foo`;
    const typedOn = `${saved}\n${savedElsewhere}`;
    await openOptions(page);
    await page.locator("#vimrc").fill(saved);
    await page.locator("#save-vimrc").click();
    await page.locator("#vimrc").fill(typedOn);
    await page.evaluate(() => (globalThis as unknown as { releaseWrite: () => void }).releaseWrite());
    await expect(page.locator("#vimrc-errors li")).toHaveCount(1);
    await expect(page.locator("#vimrc-changed")).toBeHidden();
    await expect(page.locator("#vimrc")).toHaveValue(typedOn);

    await page.evaluate(() => (globalThis as unknown as { releaseReply: () => void }).releaseReply());
    await expect(page.locator("#vimrc-status")).toContainText("Saved");
    await expect(page.locator("#vimrc-changed")).toBeHidden();
    await expect(page.locator("#vimrc")).toHaveValue(typedOn);
    expect((await storedSettings(page))?.vimrc).toBe(saved);
  });

  test("typed on after a Save whose write failed, shows the notice when another options page saves that vimrc (#159)", async ({
    page,
    context,
  }) => {
    await openOptions(page);
    // This page's writes fail; the other page's do not.
    await page.evaluate(() =>
      Object.assign(chrome.storage.sync, {
        set: () => {
          Object.assign(globalThis, { writeFailed: true });
          return Promise.reject(new Error("storage unavailable"));
        },
      }),
    );
    const typedOn = `${typed}\n${savedElsewhere}`;
    await page.locator("#vimrc").fill(typed);
    await page.locator("#save-vimrc").click();
    await expect.poll(() => page.evaluate(() => "writeFailed" in globalThis)).toBe(true);
    await page.locator("#vimrc").fill(typedOn);
    await saveVimrcElsewhere(context, typed);
    await expect.poll(async () => (await storedSettings(page))?.vimrc).toBe(typed);
    await expect(page.locator("#vimrc-changed")).toBeVisible();
    await expect(page.locator("#vimrc")).toHaveValue(typedOn);
  });

  test("edited to the vimrc saved elsewhere and saved, loses the notice and counts as no edit, though storage does not change (#159)", async ({
    page,
    context,
  }) => {
    await openOptions(page);
    await page.locator("#vimrc").fill(typed);
    await saveVimrcElsewhere(context, savedElsewhere);
    await expect(page.locator("#vimrc-changed")).toBeVisible();
    await page.locator("#vimrc").fill(savedElsewhere);
    await page.locator("#save-vimrc").click();
    await expect(page.locator("#vimrc-status")).toContainText("Saved");
    await expect(page.locator("#vimrc-changed")).toBeHidden();
    // No edit: a vimrc saved elsewhere now replaces the box.
    await saveVimrcElsewhere(context, typed);
    await expect(page.locator("#vimrc")).toHaveValue(typed);
    await expect(page.locator("#vimrc-changed")).toBeHidden();
  });
});

test("a vimrc saved in another options page replaces this page's box when it holds no edit (#159)", async ({
  page,
  context,
}) => {
  await openOptions(page);
  // Focused and not typed in: still no edit.
  await page.locator("#vimrc").focus();
  await saveVimrcElsewhere(context, savedElsewhere);
  await expect(page.locator("#vimrc")).toHaveValue(savedElsewhere);
  await expect(page.locator("#vimrc-changed")).toBeHidden();
});

test("a box saved unedited takes that save when its write lands after a vimrc saved in another options page (#159)", async ({
  page,
  context,
}) => {
  await openOptions(page);
  await page.locator("#vimrc").fill(typed);
  await page.locator("#save-vimrc").click();
  await expect.poll(async () => (await storedSettings(page))?.vimrc).toBe(typed);
  // This page's writes wait until the test releases them; the other page's do not.
  await page.evaluate(() => {
    const sync = chrome.storage.sync;
    const set = sync.set.bind(sync) as (...args: unknown[]) => Promise<void>;
    let releaseWrite!: () => void;
    const released = new Promise<void>((r) => (releaseWrite = r));
    Object.assign(globalThis, { releaseWrite });
    Object.assign(sync, {
      set: async (...args: unknown[]) => {
        await released;
        await set(...args);
      },
    });
  });
  await page.locator("#save-vimrc").click();
  await saveVimrcElsewhere(context, savedElsewhere);
  // Held no edit: the box follows the other page's save.
  await expect(page.locator("#vimrc")).toHaveValue(savedElsewhere);
  await page.evaluate(() => (globalThis as unknown as { releaseWrite: () => void }).releaseWrite());
  await expect.poll(async () => (await storedSettings(page))?.vimrc).toBe(typed);
  await expect(page.locator("#vimrc")).toHaveValue(typed);
  await expect(page.locator("#vimrc-changed")).toBeHidden();
});

test("a saved vimrc counts as no edit: a vimrc saved in another options page then replaces it (#159)", async ({
  page,
  context,
}) => {
  await openOptions(page);
  await page.locator("#vimrc").fill(typed);
  await page.locator("#save-vimrc").click();
  await expect(page.locator("#vimrc-status")).toContainText("Saved");
  expect((await storedSettings(page))?.vimrc).toBe(typed);
  // Back in the box, as a person who goes on editing after a save.
  await page.locator("#vimrc").focus();
  await saveVimrcElsewhere(context, savedElsewhere);
  await expect(page.locator("#vimrc")).toHaveValue(savedElsewhere);
  await expect(page.locator("#vimrc-changed")).toBeHidden();
});
