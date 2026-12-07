import type { Field } from "../field/Field";
import { modeLabel, type Mode } from "../engine/mode";
import type { StatusLineStyle } from "../settings/settings";
import { STATUS_HOST_TAG } from "./statusHost";
import { DRAWN_CURSOR_CSS, DrawnCursor } from "./DrawnCursor";
import { textCaretBox } from "./textCaret";

const CSS = `
:host { all: initial !important; }
:host([hidden]) { display: none !important; }
:host::backdrop { display: none !important; }
[hidden] { display: none !important; }
.host { position: fixed; z-index: 2147483647; pointer-events: none; }
.bar {
  pointer-events: auto;
  display: flex; align-items: center; gap: 8px;
  box-sizing: border-box; min-height: 22px; padding: 2px 8px;
  font: 12px/1.4 ui-monospace, Menlo, Consolas, monospace;
  color: #e6e6e6; background: #1f2430; border-radius: 0 0 4px 4px;
  box-shadow: 0 2px 6px rgba(0,0,0,.25);
}
.bar.insert { opacity: .55; }
.host.above .bar { border-radius: 4px 4px 0 0; box-shadow: 0 -2px 6px rgba(0,0,0,.25); }
.bar span { white-space: pre; }
.bar > div { display: flex; align-items: center; gap: 6px; flex: 1; }
.bar input {
  all: unset; flex: 1; min-width: 0; color: inherit; font: inherit;
  caret-color: #e6e6e6;
}
.badge {
  position: fixed; z-index: 2147483647; pointer-events: none;
  display: flex; align-items: center; gap: 6px;
  box-sizing: border-box; padding: 3px 8px; border-radius: 6px;
  font: 600 11px/1.3 ui-monospace, Menlo, Consolas, monospace; letter-spacing: .04em;
  white-space: pre; color: #e6e6e6; background: #1f2430;
  box-shadow: 0 1px 4px rgba(0,0,0,.2); opacity: .92; transition: opacity .15s ease;
}
.badge.faded { opacity: .12; }
.mirror {
  position: fixed; left: -100000px; top: 0; visibility: hidden; pointer-events: none;
  overflow: hidden;
}
.mirror .cm-editor { outline: none; }
${DRAWN_CURSOR_CSS}`;

/**
 * What the Status Line has to show, as the Session reads it from the engine:
 * the Mode (Command-line while the `:` `/` `?` input is open), whether keys
 * are pending, whether a message is open, and the register a macro is being
 * recorded into.
 */
export interface StatusState {
  mode: Mode;
  pending: boolean;
  message: boolean;
  recording: string | null;
}

type Shape = { kind: "strip" } | { kind: "badge"; text: string } | { kind: "none" };

/**
 * The shape the Status Line takes for `state` in `style` (GLOSSARY.md
 * **Status Line Style**, #164). Strip: always the strip. Compact: the strip
 * for pending keys, the command line and messages; otherwise a badge with the
 * Mode, `● REC @q` in its place in Insert or Replace while recording, nothing
 * in Insert. Minimal: the strip for the command line, messages and a
 * recording; otherwise nothing.
 */
function shapeFor(style: StatusLineStyle, state: StatusState): Shape {
  const commandLineOrMessage = state.mode === "command-line" || state.message;
  if (style === "strip") return { kind: "strip" };
  if (style === "minimal")
    return commandLineOrMessage || state.recording !== null ? { kind: "strip" } : { kind: "none" };
  if (commandLineOrMessage || state.pending) return { kind: "strip" };
  const rec = state.recording === null ? null : `● REC @${state.recording}`;
  const typing = state.mode === "insert" || state.mode === "replace";
  if (typing)
    return rec
      ? { kind: "badge", text: rec }
      : state.mode === "replace"
        ? { kind: "badge", text: modeLabel("replace") }
        : { kind: "none" };
  const label = modeLabel(state.mode);
  return { kind: "badge", text: rec ? `${label} ${rec}` : label };
}

const IN_TOP_LAYER = ":modal, :popover-open, :fullscreen";

/** `el`'s nearest inclusive ancestor in the top layer, through slots and shadow roots. */
function topLayerAncestor(el: Element | null): Element | null {
  for (let n = el; n; n = flatParent(n)) if (n.matches(IN_TOP_LAYER)) return n;
  return null;
}

function flatParent(el: Element): Element | null {
  if (el.assignedSlot) return el.assignedSlot;
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

/** How far the badge sits in from the Field's edges, in px; a Single-line Field's from its right end. */
const BADGE_INSET = 8;
const BADGE_INSET_SINGLE_LINE = 10;

function contains(r: DOMRect, x: number, y: number): boolean {
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

/** True when the two boxes share any point; a zero-width Cursor box (a line's end) counts. */
function intersects(a: DOMRect, b: DOMRect): boolean {
  return a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;
}

/**
 * The Status Line of an activated Field: mode, pending keys, recording
 * indicator, the command line for : / ?, and messages, in the shape the
 * Status Line Style gives it (#164): the strip at the Field's edge, a badge
 * inside the Field's bottom-right corner, or nothing. The engine owns the
 * content of `statusbar`, which the strip holds; this class owns the shape and
 * placement and also hosts the hidden mirror and, on a contenteditable Field,
 * the drawn Cursor (ADR 0009) in the same shadow root.
 */
export class StatusLine {
  readonly host: HTMLElement;
  readonly statusbar: HTMLElement;
  readonly mirrorContainer: HTMLElement;
  readonly cursor: DrawnCursor;
  private readonly bar: HTMLElement;
  private readonly wrap: HTMLElement;
  private readonly badge: HTMLElement;
  private readonly root: ShadowRoot;
  private visible = false;
  private state: StatusState = { mode: "normal", pending: false, message: false, recording: null };
  /** The mouse's last place in this frame's viewport, null once it left the frame. */
  private pointer: { x: number; y: number } | null = null;
  /** The animation frame the next fade check runs in, 0 when none is due. */
  private fadeFrame = 0;
  /** The Cursor's box as that check last read it: a `mousemove` reads no layout of the Field. */
  private cursorAt: DOMRect | null = null;
  /** The shape last shown, as `applyShape` names it; null before the first. */
  private shown: string | null = null;

  /**
   * `cursorOffset` gives the Cursor's offset in the Field's text (in Insert,
   * the caret's): the badge fades while the Cursor is under it.
   */
  constructor(
    private readonly field: Field,
    private statusLineStyle: StatusLineStyle,
    private readonly cursorOffset: () => number,
  ) {
    this.host = document.createElement(STATUS_HOST_TAG);
    this.root = this.host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = CSS;
    const wrap = (this.wrap = document.createElement("div"));
    wrap.className = "host";
    this.bar = document.createElement("div");
    this.bar.className = "bar";
    this.statusbar = document.createElement("div");
    this.bar.appendChild(this.statusbar);
    wrap.appendChild(this.bar);
    this.badge = document.createElement("div");
    this.badge.className = "badge";
    this.mirrorContainer = document.createElement("div");
    this.mirrorContainer.className = "mirror";
    this.root.append(style, wrap, this.badge, this.mirrorContainer);
    this.cursor = new DrawnCursor(this.root, field);

    // Keystrokes typed into the command line must not reach the page's own
    // shortcut handlers.
    for (const type of ["keydown", "keypress", "keyup"]) {
      this.host.addEventListener(type, (e) => e.stopPropagation());
    }
    this.hide();
    this.place();
    document.addEventListener("toggle", this.onToggle, true);
    window.addEventListener("scroll", this.reposition, { capture: true, passive: true });
    window.addEventListener("resize", this.reposition, { passive: true });
    // The badge catches no mouse (`pointer-events: none`), so it has no `:hover`:
    // the mouse's place is read on its way to whatever is under the badge.
    window.addEventListener("mousemove", this.onPointer, { capture: true, passive: true });
    document.addEventListener("mouseout", this.onPointerOut, { capture: true, passive: true });
  }

  /** Shows what `state` calls for in the current style. */
  update(state: StatusState): void {
    this.state = state;
    this.bar.classList.toggle("insert", state.mode === "insert");
    this.applyShape();
    // Called on every key: one typed into the Field in Insert moves the caret, and may grow
    // the Field, with no render of VimText's, so the badge's place and fade are checked again.
    if (!this.badge.hidden) this.fadeLater();
  }

  /** A Status Line Style change from the settings: applies at once (#164). */
  setStyle(style: StatusLineStyle): void {
    this.statusLineStyle = style;
    this.applyShape();
  }

  /**
   * Shows the shape the style gives the state. Called on every key, Insert
   * typing included: a shape unchanged since the last call is left as it is,
   * without reading the page's layout again.
   */
  private applyShape(): void {
    const shape = shapeFor(this.statusLineStyle, this.state);
    const key = shape.kind === "badge" ? `badge:${shape.text}` : shape.kind;
    if (key === this.shown) return;
    this.shown = key;
    this.wrap.hidden = shape.kind !== "strip";
    this.badge.hidden = shape.kind !== "badge";
    if (shape.kind === "badge" && this.badge.textContent !== shape.text) this.badge.textContent = shape.text;
    this.reposition();
  }

  private onPointer = (e: MouseEvent): void => {
    this.pointer = { x: e.clientX, y: e.clientY };
    if (!this.badge.hidden) this.fade();
  };

  /** The mouse left the frame: nothing under the badge is the mouse any more. */
  private onPointerOut = (e: MouseEvent): void => {
    if (e.relatedTarget !== null) return;
    this.pointer = null;
    this.fade();
  };

  /**
   * The badge drops to a trace of itself while the mouse or the Cursor is
   * under it, so what it covers can be read (#164).
   */
  private fade(): void {
    if (!this.visible || this.badge.hidden) return;
    const r = this.badge.getBoundingClientRect();
    const pointer = this.pointer;
    const cursor = this.cursorAt;
    const under =
      (pointer !== null && contains(r, pointer.x, pointer.y)) || (cursor !== null && intersects(r, cursor));
    this.badge.classList.toggle("faded", under);
  }

  /**
   * Reads the Cursor's box and checks the fade in the next animation frame,
   * once the render that moved the Cursor has landed in the Field and the page
   * has laid it out (a Mode change reaches the Status Line from inside the
   * mirror's update, before that render), and once for a burst of calls.
   */
  private fadeLater(): void {
    if (this.fadeFrame) return;
    this.fadeFrame = requestAnimationFrame(() => {
      this.fadeFrame = 0;
      if (!this.visible || this.badge.hidden) return;
      this.placeBadge(this.fieldRect());
      this.cursorAt = this.cursorBox();
      this.fade();
    });
  }

  /** The Field's box in this frame's viewport: the editor's, for a Monaco Field (`boxElement`). */
  private fieldRect(): DOMRect {
    return (this.field.boxElement?.() ?? this.field.element).getBoundingClientRect();
  }

  /**
   * The Cursor's box in this frame's viewport (in Insert, the caret's), null
   * where nothing is laid out: a contenteditable Field measures it in the page
   * (`cursorBox`); a Monaco Field's element is the one-line input its editor
   * keeps at the caret (`boxElement` names the editor's box); a textarea or
   * input is measured from a copy of its text (`textCaretBox`).
   */
  private cursorBox(): DOMRect | null {
    const field = this.field;
    const offset = this.cursorOffset();
    if (field.cursorBox) return field.cursorBox(offset);
    if (field.boxElement) return field.element.getBoundingClientRect();
    const el = field.element;
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement)
      return textCaretBox(el, offset, this.root);
    return null;
  }

  /**
   * Inside the Field's box, `BADGE_INSET` in from its bottom-right corner; on
   * a Single-line Field at its right end, centred top to bottom. A Field
   * taller than the viewport keeps the badge at the viewport's bottom edge
   * while the Field is on screen, as the pinned strip does.
   */
  private placeBadge(r: DOMRect): void {
    const viewport = window.innerHeight;
    const single = this.field.singleLine;
    const inset = single ? BADGE_INSET_SINGLE_LINE : BADGE_INSET;
    const { offsetWidth: w, offsetHeight: h } = this.badge;
    const bottom = Math.min(r.bottom, viewport) - inset - h;
    const top = single ? r.top + (r.height - h) / 2 : Math.max(r.top + inset, bottom);
    this.badge.style.visibility = r.bottom > 0 && r.top < viewport ? "" : "hidden";
    this.badge.style.left = `${r.right - inset - w}px`;
    this.badge.style.top = `${top}px`;
  }

  show(): void {
    this.visible = true;
    this.host.hidden = false;
    this.place();
    this.reposition();
  }

  hide(): void {
    this.visible = false;
    this.host.hidden = true;
    this.host.removeAttribute("popover");
  }

  /**
   * Puts the host where it paints over its Field (DESIGN.md "Status Line",
   * docs/engine-seams.md "Top layer"; #77). No z-index paints over the top
   * layer, so for a Field inside a top-layer element (a modal dialog, an open
   * popover, a fullscreen element) the host is a manual popover, shown anew
   * each time and so above everything shown before it. It is a child of that
   * element too: a modal dialog makes everything outside it inert, the
   * command line included. Anywhere else the host is a plain child of the
   * root element.
   */
  private place(): void {
    const el = this.field.element;
    const layer = topLayerAncestor(flatParent(el));
    const parent = layer ?? document.documentElement ?? document.body;
    this.host.removeAttribute("popover");
    if (this.host.parentNode !== parent) parent.appendChild(this.host);
    if (!this.visible || !(layer || el.matches(IN_TOP_LAYER))) return;
    this.host.popover = "manual";
    this.host.showPopover();
  }

  /**
   * The page opened a top-layer element, over the host if the host was there
   * already: raise it again. One this listener never hears of (opened inside
   * a shadow root) is raised over by the `show` of the Field's next focus.
   */
  private onToggle = (e: Event): void => {
    if (!this.visible || e.target === this.host) return;
    if (e.target instanceof Element && e.target.matches(IN_TOP_LAYER)) this.place();
  };

  /**
   * Below the Field when the strip fits in the viewport there, above it
   * otherwise (a Field flush with the bottom of a short iframe), and below
   * again when neither fits. A Field too tall for the Field and the strip to
   * fit in the viewport gets the strip pinned to the viewport's bottom edge
   * (below the Field once its bottom edge is scrolled into view), hidden while
   * the Field is off screen. The viewport is this frame's own.
   */
  reposition = (): void => {
    if (!this.visible) return;
    const r = this.fieldRect();
    this.mirrorContainer.style.height = `${Math.max(16, r.height)}px`;
    if (!this.badge.hidden) {
      this.placeBadge(r);
      this.fadeLater();
    }
    if (this.wrap.hidden) return;
    const wrap = this.wrap;
    const height = this.bar.offsetHeight;
    const viewport = window.innerHeight;
    const pinned = r.height + height > viewport;
    const above = !pinned && r.bottom + height > viewport && r.top - height >= 0;
    const onScreen = r.bottom > 0 && r.top < viewport;
    wrap.style.visibility = pinned && !onScreen ? "hidden" : "";
    wrap.classList.toggle("above", above);
    wrap.style.left = `${r.left}px`;
    wrap.style.top = `${pinned ? Math.min(r.bottom, viewport - height) : above ? r.top - height : r.bottom}px`;
    wrap.style.width = `${r.width}px`;
  };

  destroy(): void {
    window.removeEventListener("scroll", this.reposition, { capture: true });
    window.removeEventListener("resize", this.reposition);
    document.removeEventListener("toggle", this.onToggle, true);
    window.removeEventListener("mousemove", this.onPointer, { capture: true });
    document.removeEventListener("mouseout", this.onPointerOut, { capture: true });
    cancelAnimationFrame(this.fadeFrame);
    this.cursor.destroy();
    this.host.remove();
  }
}
