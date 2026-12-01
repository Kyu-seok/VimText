import type { Page } from "@playwright/test";
import { test, expect, extensionId, openOptions, ready, setSettings, slowStorageReads } from "./extension";

const optionsUrl = `chrome-extension://${extensionId}/options/options.html`;

/** The settings as stored, read through the extension page `page` is on. */
const stored = (page: Page) =>
  page.evaluate(
    async () =>
      (await chrome.storage.sync.get("settings"))["settings"] as
        { vimrc?: string; plugins?: { surround?: boolean }; monacoField?: boolean } | undefined,
  );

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
    await expect.poll(async () => (await stored(page))?.monacoField).toBe(false);
    expect(await stored(page)).not.toHaveProperty("monaco");
  });

  test("switched off it is stored off and still off at the next open; switched on it is stored on", async ({
    page,
  }) => {
    await openOptions(page);
    const box = page.getByLabel("Vim in Monaco code editors");
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect.poll(async () => (await stored(page))?.monacoField).toBe(false);
    await page.reload();
    await ready(page);
    await expect(box).not.toBeChecked();
    await box.check();
    await expect.poll(async () => (await stored(page))?.monacoField).toBe(true);
  });
});

// The page reads the settings once as it opens; a person can act before that
// read lands, the more so on a loaded machine (#150). What they enter then is
// kept: the stored value the read returns does not overwrite it.
test.describe("before the options page has read the settings", () => {
  test.beforeEach(({ context }) => slowStorageReads(context));

  test("a Plugin ticked is stored and stays ticked", async ({ page }) => {
    await page.goto(optionsUrl);
    await page.locator("#plugin-surround").check();
    await expect.poll(async () => (await stored(page))?.plugins?.surround).toBe(true);
    await expect(page.locator("#plugin-surround")).toBeChecked();
  });

  test("a vimrc typed and saved is stored", async ({ page }) => {
    await page.goto(optionsUrl);
    await page.locator("#vimrc").fill("nnoremap Y y$");
    await page.locator("#save-vimrc").click();
    await expect(page.locator("#vimrc-status")).toContainText("Saved");
    expect((await stored(page))?.vimrc).toBe("nnoremap Y y$");
  });
});

// A failed first read must not lock the person out of the setting they need to
// fix (#150): the controls take input and the page says the read failed.
test.describe("when the options page cannot render the stored settings", () => {
  test("a rejected read leaves the controls enabled and shows that the settings could not be read", async ({
    page,
    context,
  }) => {
    await context.addInitScript(() => {
      const sync = globalThis.chrome?.storage?.sync;
      if (sync) Object.assign(sync, { get: () => Promise.reject(new Error("storage unavailable")) });
    });
    await page.goto(optionsUrl);
    await expect(page.locator("#vimrc")).toBeEnabled();
    await expect(page.locator("#plugin-surround")).toBeEnabled();
    await expect(page.locator("#load-error")).toContainText("The settings could not be read");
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
    await expect(page.locator("#load-error")).toContainText("The settings could not be read");
  });
});
