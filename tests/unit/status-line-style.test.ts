import { describe, it, expect, afterEach, vi } from "vitest";
import { TextareaField } from "../../src/field/TextareaField";
import { ContentEditableField } from "../../src/field/ContentEditableField";
import type { Field } from "../../src/field/Field";
import { Session } from "../../src/bridge/Session";
import type { StatusLineStyle } from "../../src/settings/settings";
import { Sessions } from "../../src/content/Sessions";
import { caretAt, editableHost } from "./contenteditable";
import { hostCount, keydown as keydownOn, settle, statusText } from "./dom";
import { settledKeyDriver } from "./keys";
import { controlledPort, settingsFor } from "./settings-port";

/**
 * What the Status Line shows in each Status Line Style (GLOSSARY.md, #164),
 * read through `statusText`: the strip's text while the strip shows, the
 * badge's while the badge shows, "" while neither does. A strip's text always
 * holds the engine's `--MODE--` or its dialog, which a badge's never does, so
 * the text tells the two apart.
 *
 * Coverage (CODING_STANDARDS rule 5): every row of the ticket's table in each
 * style, in Normal, Visual, Insert and Replace, on a textarea, a Single-line
 * Field, a contenteditable host and a contenteditable host inside an open
 * shadow root.
 */

type Placement = "textarea" | "single-line" | "contenteditable" | "shadow root";

let session: Session | null = null;
const { keydown, keys } = settledKeyDriver(() => session!);
const cleanups: Array<() => void> = [];

afterEach(async () => {
  // A macro recording is the engine's, one per page: stopped, so it does not run on into the next test.
  if (session && /REC|recording/.test(statusText())) {
    await keydown("Escape");
    await keys("q");
  }
  session?.destroy();
  session = null;
  for (const c of cleanups.splice(0)) c();
});

/** A Session in `style` on a focused Field of `placement`, its caret at the start. */
function mount(placement: Placement, statusLineStyle: StatusLineStyle): void {
  let field: Field;
  if (placement === "textarea" || placement === "single-line") {
    const el = document.createElement(placement === "textarea" ? "textarea" : "input");
    el.value = "one two three";
    el.style.cssText = "position:fixed; left:0; top:0; width:300px; font:14px/1.4 monospace";
    document.body.appendChild(el);
    el.focus();
    el.setSelectionRange(0, 0);
    field = new TextareaField(el);
    cleanups.push(() => el.remove());
  } else {
    let parent: Node = document.body;
    if (placement === "shadow root") {
      const component = document.createElement("div");
      document.body.appendChild(component);
      parent = component.attachShadow({ mode: "open" });
      cleanups.push(() => component.remove());
    }
    const host = editableHost("<p>one two three</p>", { parent });
    host.focus();
    caretAt(host.firstChild!.firstChild!, 0);
    field = new ContentEditableField(host);
    cleanups.push(() => host.remove());
  }
  cleanups.unshift(() => field.destroy());
  session = new Session(field, { vimrc: "", statusLineStyle });
}

/** Types `line` into the open command line and presses Enter there. */
function submitCommandLine(line: string): void {
  const input = session!.status.statusbar.querySelector("input")!;
  input.value = line;
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true }));
}

/** What a cell expects: the strip, holding this text, a badge reading exactly this, or nothing. */
type Shown = { strip: string } | { badge: string } | "nothing";

interface Row {
  state: string;
  reach: () => Promise<void>;
  strip: Shown;
  compact: Shown;
  minimal: Shown;
}

const ROWS: Row[] = [
  {
    state: "Insert",
    reach: () => keys("i"),
    strip: { strip: "INSERT" },
    compact: "nothing",
    minimal: "nothing",
  },
  {
    state: "Insert while recording",
    reach: () => keys("qqi"),
    strip: { strip: "recording @q" },
    compact: { badge: "● REC @q" },
    minimal: { strip: "recording @q" },
  },
  {
    state: "Replace while recording",
    reach: () => keys("qqR"),
    strip: { strip: "recording @q" },
    compact: { badge: "● REC @q" },
    minimal: { strip: "recording @q" },
  },
  {
    state: "Normal",
    reach: async () => {},
    strip: { strip: "--NORMAL--" },
    compact: { badge: "NORMAL" },
    minimal: "nothing",
  },
  {
    state: "Normal while recording",
    reach: () => keys("qq"),
    strip: { strip: "recording @q" },
    compact: { badge: "NORMAL ● REC @q" },
    minimal: { strip: "recording @q" },
  },
  {
    state: "Visual",
    reach: () => keys("v"),
    strip: { strip: "--VISUAL--" },
    compact: { badge: "VISUAL" },
    minimal: "nothing",
  },
  {
    state: "Visual while recording",
    reach: () => keys("qqv"),
    strip: { strip: "recording @q" },
    compact: { badge: "VISUAL ● REC @q" },
    minimal: { strip: "recording @q" },
  },
  {
    state: "Visual Line",
    reach: () => keys("V"),
    strip: { strip: "--VISUAL LINE--" },
    compact: { badge: "VISUAL LINE" },
    minimal: "nothing",
  },
  {
    state: "Replace",
    reach: () => keys("R"),
    strip: { strip: "--REPLACE--" },
    compact: { badge: "REPLACE" },
    minimal: "nothing",
  },
  {
    state: "pending keys d2",
    reach: () => keys("d2"),
    strip: { strip: "d2" },
    compact: { strip: "d2" },
    minimal: "nothing",
  },
  {
    state: 'pending keys "a',
    // The engine empties its pending text once the register is taken: the strip reads `--NORMAL--`.
    reach: () => keys('"a'),
    strip: { strip: "--NORMAL--" },
    compact: { strip: "--NORMAL--" },
    minimal: "nothing",
  },
  {
    state: "the command line",
    reach: () => keys(":"),
    strip: { strip: ":" },
    compact: { strip: ":" },
    minimal: { strip: ":" },
  },
  {
    state: "a message (a Vim error)",
    reach: async () => {
      await keys(":");
      submitCommandLine("zz");
      await session!.settled();
    },
    strip: { strip: "Not an editor command" },
    compact: { strip: "Not an editor command" },
    minimal: { strip: "Not an editor command" },
  },
  {
    // VimText's own notices (a Refused Edit, a clipboard notice) open as `:w`'s does: `Mirror.notify`.
    state: "a notice of VimText's own (:w)",
    reach: async () => {
      await keys(":");
      submitCommandLine("w");
      await session!.settled();
    },
    strip: { strip: "nothing to write" },
    compact: { strip: "nothing to write" },
    minimal: { strip: "nothing to write" },
  },
];

function expectShown(shown: Shown): void {
  const text = statusText();
  if (shown === "nothing") expect(text).toBe("");
  else if ("badge" in shown) expect(text).toBe(shown.badge);
  else {
    expect(text).toContain(shown.strip);
    expect(text).not.toMatch(/^(NORMAL|VISUAL|REPLACE|●)/); // not a badge's text
  }
}

const PLACEMENTS: Placement[] = ["textarea", "single-line", "contenteditable", "shadow root"];
const STYLES: StatusLineStyle[] = ["strip", "compact", "minimal"];

describe.each(PLACEMENTS)("the Status Line on a %s Field", (placement) => {
  describe.each(STYLES)("in the %s style", (style) => {
    it.each(ROWS.map((r) => [r.state, r] as const))("in %s", async (_, row) => {
      mount(placement, style);
      await keydown("Escape");
      await row.reach();
      expectShown(row[style]);
    });
  });
});

describe("a Status Line Style change in the settings", () => {
  it("switches the style on a Field already in a Session, keeping its Mode", async () => {
    const page = document.createElement("textarea");
    page.value = "one two";
    document.body.appendChild(page);
    cleanups.push(() => page.remove());
    const { port, arrive, change } = controlledPort();
    const sessions = new Sessions(document, port, location.origin);
    cleanups.unshift(() => sessions.destroy());
    arrive({ ...settingsFor(null), statusLineStyle: "compact" });
    await settle();
    page.focus();
    keydownOn(page, "Escape");
    keydownOn(page, "v");
    expect(statusText()).toBe("VISUAL");
    change({ ...settingsFor(null), statusLineStyle: "strip" });
    expect(statusText()).toBe("--VISUAL--");
    change({ ...settingsFor(null), statusLineStyle: "minimal" });
    expect(statusText()).toBe("");
    expect(hostCount()).toBe(1);
  });
});

describe("a notice in Compact", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("widens the badge into the strip, and the badge comes back once the notice closes on its own", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mount("textarea", "compact");
    await keydown("Escape");
    expect(statusText()).toBe("NORMAL");
    await keys(":");
    submitCommandLine("w");
    expect(statusText()).toContain("nothing to write");
    vi.advanceTimersByTime(5000);
    expect(statusText()).toBe("NORMAL");
  });
});

describe("a recording with two Fields Activated (CODING_STANDARDS rule 9)", () => {
  it("started in the second Field shows on the first once it has focus, and is gone from it once stopped", async () => {
    const [a, b] = ["one", "two"].map((text) => {
      const el = document.createElement("textarea");
      el.value = text;
      document.body.appendChild(el);
      cleanups.push(() => el.remove());
      return el;
    }) as [HTMLTextAreaElement, HTMLTextAreaElement];
    const { port, arrive } = controlledPort();
    const sessions = new Sessions(document, port, location.origin);
    cleanups.unshift(() => sessions.destroy());
    arrive({ ...settingsFor(null), statusLineStyle: "compact" });
    await settle();
    for (const el of [a, b]) {
      el.focus();
      keydownOn(el, "Escape");
    }
    expect(hostCount()).toBe(2);
    keydownOn(b, "q");
    keydownOn(b, "q");
    a.focus();
    // `statusText` reads the first host, the first Field's.
    expect(statusText()).toBe("NORMAL ● REC @q");
    // Stopped where it started: a `q` in the first Field would close the indicator the second
    // Field's engine opened, and that engine focuses its own Field as its dialog closes.
    b.focus();
    keydownOn(b, "q");
    a.focus();
    expect(statusText()).toBe("NORMAL");
  });
});
