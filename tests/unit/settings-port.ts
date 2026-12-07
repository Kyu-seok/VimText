import type { SettingsPort } from "../../src/content/Sessions";
import { DEFAULT_SETTINGS, type Settings, type SitePolicy } from "../../src/settings/settings";

/**
 * Settings with this origin's Site Policy set; `null` leaves the origin unknown ("insert").
 * The Status Line Style is Strip: the suites that use these read the Mode, Insert included,
 * from the strip's text (`statusText`), which Compact and Minimal do not show in Insert (#164).
 */
export function settingsFor(policy: SitePolicy | null, vimrc = ""): Settings {
  return {
    ...DEFAULT_SETTINGS,
    vimrc,
    sites: policy ? { [location.origin]: policy } : {},
    statusLineStyle: "strip",
  };
}

/** A settings port whose load and later deliveries the test controls. */
export function controlledPort() {
  let resolveLoad: (s: Settings) => void = () => {};
  let handler: ((s: Settings) => void) | null = null;
  const port: SettingsPort = {
    load: () => new Promise<Settings>((r) => (resolveLoad = r)),
    watch: (h) => {
      handler = h;
      return () => (handler = null);
    },
  };
  return {
    port,
    /** The storage read completes. */
    arrive: (s: Settings) => resolveLoad(s),
    /** A later change, as the popup or options page would make. */
    change: (s: Settings) => handler?.(s),
  };
}
