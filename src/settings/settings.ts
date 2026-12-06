/** Site Policy: what VimText does on a given origin. */
export type SitePolicy = "off" | "insert" | "normal";

/** GLOSSARY.md **Status Line Style**: how much of the page the Status Line covers. */
export type StatusLineStyle = "strip" | "compact" | "minimal";

const STYLES: readonly StatusLineStyle[] = ["strip", "compact", "minimal"];

/** Whether `value` is a Status Line Style this version knows. */
export function isStatusLineStyle(value: unknown): value is StatusLineStyle {
  return STYLES.includes(value as StatusLineStyle);
}

export interface Settings {
  /** Global kill switch. */
  enabled: boolean;
  /** Site Policy by origin (scheme + host [+ port]). Unknown origins → "insert". */
  sites: Record<string, SitePolicy>;
  /** Ex commands run on every Activation. */
  vimrc: string;
  plugins: { surround: boolean; targets: boolean };
  /**
   * Monaco code editors are Fields (the Monaco Field; ADR 0010). On unless
   * switched off (ADR 0011). A key of its own: the `monaco` an install stored
   * while the Monaco Field shipped off is not read, so that install reads on.
   */
  monacoField: boolean;
  /**
   * The Status Line Style, one value for every Site (#164). An install that
   * stored its settings before the setting existed has no key, and reads the default.
   */
  statusLineStyle: StatusLineStyle;
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  sites: {},
  vimrc: "",
  plugins: { surround: false, targets: false },
  monacoField: true,
  statusLineStyle: "compact",
};

export function policyFor(settings: Settings, origin: string): SitePolicy {
  if (!settings.enabled) return "off";
  return settings.sites[origin] ?? "insert";
}

/**
 * The Site a document belongs to (GLOSSARY.md **Site**): the top page's origin,
 * read by a frame as the last of its `ancestorOrigins` (ADR 0005). A top-level
 * document has none; a browser without the property at all (Firefox) yields
 * the frame's own origin.
 */
export function siteOrigin(location: { origin: string; ancestorOrigins?: ArrayLike<string> }): string {
  const ancestors = location.ancestorOrigins;
  return ancestors?.length ? ancestors[ancestors.length - 1]! : location.origin;
}

/** "insert" is the default, so choosing it forgets the origin rather than storing it. */
export function setSitePolicy(settings: Settings, origin: string, policy: SitePolicy): void {
  if (policy === "insert") delete settings.sites[origin];
  else settings.sites[origin] = policy;
}

/**
 * Stored settings over the defaults. The `monaco` an install stored while the
 * Monaco Field shipped off is dropped, so a save does not write it back.
 */
function merge(stored: (Partial<Settings> & { monaco?: unknown }) | undefined): Settings {
  const { monaco: _, ...kept } = stored ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...kept,
    sites: { ...(kept.sites ?? {}) },
    plugins: { ...DEFAULT_SETTINGS.plugins, ...(kept.plugins ?? {}) },
    // A value this version does not know (one a later version stored) reads as the default.
    statusLineStyle: isStatusLineStyle(kept.statusLineStyle)
      ? kept.statusLineStyle
      : DEFAULT_SETTINGS.statusLineStyle,
  };
}

export async function loadSettings(): Promise<Settings> {
  const stored = (await chrome.storage.sync.get("settings")) as { settings?: Partial<Settings> };
  return merge(stored.settings);
}

async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.sync.set({ settings });
}

/** The last update this context started; the next one reads the settings after it is stored. */
let lastUpdate: Promise<unknown> = Promise.resolve();

/**
 * Reads the settings, applies `patch` and stores them whole, after every update this context
 * started before it: two run side by side would read the same settings, and the later write
 * would drop the earlier change (#152). A failed update does not stop the next one.
 */
export function updateSettings(patch: (s: Settings) => void): Promise<Settings> {
  const update = lastUpdate.then(async () => {
    const s = await loadSettings();
    patch(s);
    await saveSettings(s);
    return s;
  });
  lastUpdate = update.catch(() => {});
  return update;
}

/** Calls `handler` with fresh settings whenever they change in any context. */
export function watchSettings(handler: (s: Settings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== "sync" || !("settings" in changes)) return;
    handler(merge(changes["settings"]?.newValue as Partial<Settings> | undefined));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
