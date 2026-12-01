import { test, expect, extensionId, slowStorageReads } from "./extension";

// The popup reads the settings once as it opens; a person can click before that
// read lands, the more so on a loaded machine (#150). Their click is stored.

test("a click on Enabled everywhere before the popup has read the settings turns VimText off", async ({
  page,
  context,
}) => {
  await slowStorageReads(context);
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await page.locator("#enabled").click();
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          ((await chrome.storage.sync.get("settings"))["settings"] as { enabled?: boolean })?.enabled,
      ),
    )
    .toBe(false);
  await expect(page.locator("#enabled")).not.toBeChecked();
});
