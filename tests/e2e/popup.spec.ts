import {
  test,
  expect,
  extensionId,
  holdStorageReads,
  releaseStorageReads,
  storedSettings,
} from "./extension";

// The popup reads the settings once as it opens; a person can click before that
// read lands, the more so on a loaded machine (#150). Its checkbox takes no
// click until then, and a click after is stored.

test("Enabled everywhere is disabled until the popup has read the settings; a click then turns VimText off", async ({
  page,
  context,
}) => {
  await holdStorageReads(context);
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await expect(page.locator("#enabled")).toBeDisabled();
  await releaseStorageReads(page);
  // `click` waits for the checkbox to be enabled.
  await page.locator("#enabled").click();
  await expect.poll(async () => (await storedSettings(page))?.enabled).toBe(false);
  await expect(page.locator("#enabled")).not.toBeChecked();
});

test("a failed read leaves Enabled everywhere enabled and ticked, and says so; a click then turns VimText off", async ({
  page,
  context,
}) => {
  // Only the popup's first read fails; the click's own read then succeeds.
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
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await expect(page.locator("#enabled")).toBeEnabled();
  // VimText is on unless turned off, so a click turns it off.
  await expect(page.locator("#enabled")).toBeChecked();
  await expect(page.getByRole("alert")).toHaveText(
    "The stored settings could not be shown. Changing a setting here replaces them.",
  );
  await page.locator("#enabled").click();
  await expect.poll(async () => (await storedSettings(page))?.enabled).toBe(false);
});

test("Enabled everywhere takes a click before the popup has found the current tab", async ({
  page,
  context,
}) => {
  // Holds `chrome.tabs.query` until the test releases it, as `holdStorageReads` holds reads.
  await context.addInitScript(() => {
    const tabs = globalThis.chrome?.tabs;
    if (!tabs) return;
    const query = tabs.query.bind(tabs) as (...args: unknown[]) => Promise<unknown>;
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    Object.assign(globalThis, { releaseTabQueries: release });
    Object.assign(tabs, { query: (...args: unknown[]) => released.then(() => query(...args)) });
  });
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await expect(page.locator("#enabled")).toBeEnabled();
  await page.evaluate(() => (globalThis as unknown as { releaseTabQueries: () => void }).releaseTabQueries());
  await expect(page.locator("#origin")).not.toBeEmpty();
});
