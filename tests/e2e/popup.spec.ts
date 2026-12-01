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
