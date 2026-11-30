import type { ChangeSet } from "@codemirror/state";
import type { Field, FieldSelection, WrappingStyle } from "./Field";
import { diffHunks, diffText, type TextDiff } from "./diff";
import { project, type DomPoint, type Projection, type Side } from "./projection";
import { readDomSelection, selectDom } from "./domSelection";
import {
  deleteMarker,
  insertAtomHtml,
  insertMarker,
  nextTask,
  offerRestore,
  replaceDomRange,
  settleEditor,
  type Pauses,
} from "./editingCommands";
import { ATOM_CHAR, atomText } from "./atoms";
import { cursorBoxAt } from "./cursorBox";

/**
 * An Atom a write or the page's own editing removed, kept so an undo that
 * writes its U+FFFC back can restore the element.
 */
interface RemovedAtom {
  html: string;
  /** Its offset when removed: an undo writes its U+FFFC back at that same offset. */
  offset: number;
}

/** Holds an Atom's place while it is inserted (see `insertAtom`). */
const MARKER = "\u200b";

/**
 * The least time between the host's last change, whoever made it (a DOM
 * mutation inside it, or a `selectionchange`), and the selection that starts
 * a span of a write (ADR 0008: the minimum gap between writes, and between
 * the spans of one). Slate ignores `selectionchange` from the moment it
 * renders until a `setTimeout` it set then has fired (docs/engine-seams.md,
 * "Slate ignores selectionchange after it renders"), and it takes a deletion
 * at its own selection, not the event's target, so a span selected sooner is
 * deleted at Slate's stale caret. A render that only moves the selection (Slate
 * putting back its own after taking VimText's cursor) changes no node, and
 * shows only as a `selectionchange`.
 *
 * Set by the Slate fixture's cases in tests/e2e/slate.spec.ts. "x r cw inside
 * the bold run": a `!` Slate typed itself, then Esc and `0dw` at Playwright's
 * pace, deleted the `!` instead of `the ` unless the write waited 15–20 ms
 * from Slate's render of the `!` (a gap counted only from VimText's own last
 * write missed it), which is why the gap counts from any change to the host.
 * "u and Ctrl-r restore Slate's text": `G` then `dd` merged the first two
 * lines at Slate's stale caret, Slate having re-rendered only its selection
 * after `G`, which is why a `selectionchange` counts. With the reselection in
 * `replaceDomRange`, those two, "Slate's own history" and `J` failed at 0 ms
 * and every case passed four runs at 10 ms; 20 ms, what the spike measured,
 * leaves a margin of two. (tests/unit/slate.test.ts, "dd then dd in one
 * burst", first set it at 6 ms, before the reselection made it pass at 0.)
 */
const WRITE_GAP_MS = 20;

/** The person's own ways to move a selection, besides a key: each releases the one VimText holds. */
const PERSON_SELECTS = ["pointerdown", "mousedown", "touchstart", "compositionstart"] as const;

/**
 * How many selections VimText set before the held one a stale one put back
 * may be: Slate puts back the cursor it took, which VimText may have moved
 * more than once before Slate rendered it.
 */
const HELD_EARLIER = 3;

/**
 * The side of the boundary at `from` that held the text a write deleted from
 * `from` to `to` (owner decision on #63): the text node the first deleted
 * character shared with the character before the span, or with the one after
 * it. None when it shared neither (a run deleted whole) or the span is no
 * deletion.
 */
function deletedSide(projection: Projection, from: number, to: number): Side | null {
  if (to <= from) return null;
  const nodeOf = (i: number): Node | null => {
    if (i < 0 || i >= projection.text.length) return null;
    const { node } = projection.toDom(i);
    return node.nodeType === Node.TEXT_NODE ? node : null;
  };
  const deleted = nodeOf(from);
  if (!deleted) return null;
  if (nodeOf(from - 1) === deleted) return "before";
  if (nodeOf(to) === deleted) return "after";
  return null;
}

/** The last of `changes`: its range in the text before them and after, and how much it inserts. */
function lastChange(
  changes: ChangeSet,
): { fromA: number; toA: number; fromB: number; toB: number; inserted: number } | undefined {
  const found: { fromA: number; toA: number; fromB: number; toB: number; inserted: number }[] = [];
  changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    found.push({ fromA, toA, fromB, toB, inserted: inserted.length });
  });
  return found.at(-1);
}

/** How many removed Atoms a Field keeps for undo; older ones come back as nothing. */
const REMOVED_ATOMS_KEPT = 200;

/**
 * The span a write replaces and what it inserts there. An edit that removes
 * text next to a space takes that space along and writes it back: Chrome's
 * `delete` drops the whitespace-only text node it would leave at the edge of a
 * block (`quick <b>brown</b>` minus `quick` loses the space), and the text
 * typed there next would join the bold run. A replacement that starts in the
 * plain text keeps that node, and `insertText` writes a no-break space where a
 * plain one would collapse (the projection reads it as a space). Only a space
 * the edit would leave at a line's or a table cell's edge is at risk and taken along: one taken
 * mid-line is written back in the style of the span's start, so `cw` on the
 * last word of a bold run would turn the plain space after it bold (#46).
 */
function keepAdjacentSpaces(
  old: string,
  diff: TextDiff,
  text: string,
): { from: number; to: number; insert: string } {
  let from = diff.start;
  let to = diff.endOld;
  let insert = text.slice(diff.start, diff.endNew);
  if (to === from) return { from, to, insert };
  // A line's edge or a table cell's (cells join by a tab).
  const atLineStart = from === 0 || old[from - 1] === "\n" || old[from - 1] === "\t";
  const atLineEnd = to === old.length || old[to] === "\n" || old[to] === "\t";
  if (old[to] === " " && atLineStart) {
    to++;
    insert += " ";
  }
  if (old[from - 1] === " " && atLineEnd) {
    from--;
    insert = " " + insert;
  }
  return { from, to, insert };
}

/**
 * Whole lines added or removed are written at the end of the line above, as
 * Enter or Backspace there would. The diff places a linewise insertion
 * (`o`, a linewise `p`: `X\n` after a `\n`) at the start of the next line,
 * inside the next block, so it lands in the list below; and a linewise
 * deletion (`dd`: `X\n` after a `\n`) from the start of the line to the start
 * of the next, which merges the next block into this one's element (the
 * paragraph below a list becomes a list item). Sliding the span left by the
 * newline it ends with is the same text change: `\nX` at the end of the
 * line above, so a new block is the current line's kind and a removed line
 * leaves its neighbours in their own blocks.
 */
function breakAtLineEnd(
  old: string,
  span: { from: number; to: number; insert: string },
): { from: number; to: number; insert: string } {
  const { from, to, insert } = span;
  if (old[from - 1] !== "\n") return span;
  if (from === to && insert.endsWith("\n")) {
    return { from: from - 1, to: from - 1, insert: "\n" + insert.slice(0, -1) };
  }
  if (!insert && to > from && old[to - 1] === "\n") return { from: from - 1, to: to - 1, insert };
  return span;
}

/**
 * Field implementation for a contenteditable editing host (DESIGN.md
 * "contenteditable Fields", ADR 0007). Its text is the host's plain-text
 * projection (`project`), read afresh on every call so the page's editor is
 * always the truth; its selection is the native one mapped through the
 * projection. `setValue` writes only the span that differs, through the
 * browser's editing commands (`replaceDomRange`), never by mutating the DOM.
 *
 * A write is asynchronous (ADR 0008): each span is selected once the editor
 * has settled from the host's last change (`WRITE_GAP_MS`), each step comes a
 * task after the selection or the step before, and the promise resolves a
 * task after the last, once the editor has caught up. The host's `input` events
 * until then are the write's own. `destroy` stops a write between two steps,
 * and so does the host leaving the document.
 */
export class ContentEditableField implements Field {
  private writing = false;
  private destroyed = false;
  /** When the host last changed (`performance.now()`): a span waits `WRITE_GAP_MS` from it. */
  private lastChangeAt = -Infinity;
  private readonly noteChange = () => {
    this.lastChangeAt = performance.now();
  };
  private readonly hostMutations = new MutationObserver(this.noteChange);
  /**
   * The selection VimText last set, held until the person acts (a key
   * VimText lets through, a pointer, a composition) or a write starts, with
   * the few it set before on the same text: an editor that puts one of those
   * back over it meanwhile is undone once (`holdSelection`).
   */
  private held: {
    anchor: number;
    head: number;
    side: Side;
    text: string;
    earlier: FieldSelection[];
  } | null = null;
  /**
   * Where the Insert caret goes on a boundary between two runs of text, and
   * where text written there lands (owner decision on #63): at offset `at`,
   * the text unchanged since, `side`. A write that deleted text records the
   * side that held it; an Insert caret set records the side it took; a write
   * that inserted at it records the insertion's end, on the same side.
   */
  private caretSide: { at: number; side: Side; text: string } | null = null;
  private readonly release = () => {
    this.held = null;
  };
  private readonly onSelectionChange = () => {
    this.noteChange();
    this.holdSelection();
  };
  private inputHandlers = new Set<() => void>();
  /** The last selection set or read inside the host, answered while the native one is elsewhere. */
  private lastSelection: FieldSelection = { anchor: 0, head: 0 };
  /** Atoms removed from the host, oldest first. */
  private removedAtoms: RemovedAtom[] = [];
  /** The Atoms at the last read, so the page's own edit that removes one (an Insert-mode Backspace) is noticed. */
  private knownAtoms: { element: Element; offset: number }[] = [];

  /**
   * `singleLine` is the host's own declaration (`aria-multiline="false"`),
   * decided by `resolveField`: the Session then applies every Single-line rule.
   */
  constructor(
    readonly element: HTMLElement,
    readonly singleLine = false,
  ) {
    element.addEventListener("input", this.handleInput);
    this.hostMutations.observe(element, { subtree: true, childList: true, characterData: true });
    const doc = element.ownerDocument;
    doc.addEventListener("selectionchange", this.onSelectionChange);
    // A key VimText takes stops at its document capture listener and never
    // bubbles this far; one it lets through is the person's.
    doc.defaultView?.addEventListener("keydown", this.release);
    for (const type of PERSON_SELECTS) doc.addEventListener(type, this.release, { capture: true });
    this.noteAtoms(project(element));
  }

  private handleInput = () => {
    if (this.writing) return;
    const projection = project(this.element);
    const present = new Set(projection.atoms.map((a) => a.element));
    for (const a of this.knownAtoms) {
      if (!present.has(a.element)) this.keepRemovedAtom(a.element, a.offset);
    }
    this.noteAtoms(projection);
    for (const h of this.inputHandlers) h();
  };

  private noteAtoms(projection: Projection): void {
    this.knownAtoms = projection.atoms.map((a) => ({ element: a.element, offset: a.offset }));
  }

  getValue(): string {
    return project(this.element).text;
  }

  /** Resolves once the write has settled. One write at a time: the Session waits for one before the next. */
  setValue(text: string, changes?: ChangeSet): Promise<void> {
    const before = project(this.element);
    const old = before.text;
    if (old === text) return Promise.resolve();
    const caret = changes ? this.caretSideAfter(before, changes) : null;
    // Each changed span on its own, first to last (`diffHunks`): the text
    // after the k-th is the new text up to its end and the old text after it.
    const textAfterEachSpan = diffHunks(old, text).map((h) => text.slice(0, h.toNew) + old.slice(h.toOld));
    this.writing = true;
    this.held = null;
    const write = async (): Promise<void> => {
      try {
        for (const target of textAfterEachSpan) await this.writeSpan(target);
        // The editor's answer to the last step (a re-render, a rewrite) is part of the write.
        await nextTask();
      } finally {
        this.writing = false;
        if (!this.destroyed) {
          const projection = project(this.element);
          this.noteAtoms(projection);
          this.caretSide = caret && { ...caret, text: projection.text };
        }
      }
    };
    return write();
  }

  /**
   * Where the Insert caret's side stands after the mirror's `changes` to
   * `before` (owner decision on #63), read from those changes, never from a
   * diff of the texts (CODING_STANDARDS rule 13; a diff puts a deletion beside
   * the same characters wherever it likes: `s` on the first `b` of
   * `a<b>bbc</b>` read as the second's, inside the run). When the last of them
   * deleted text and inserted none: where it was, on the side that held it.
   * When it inserted at the Insert caret, on the caret's side (`sideAt`): at
   * its end, on that side, so the next write of keys typed meanwhile lands in
   * the same run (under load they come as more than one write). Otherwise none.
   */
  private caretSideAfter(before: Projection, changes: ChangeSet): { at: number; side: Side } | null {
    if (changes.length !== before.text.length) return null;
    const last = lastChange(changes);
    if (!last) return null;
    if (last.inserted === 0) {
      const side = deletedSide(before, last.fromA, last.toA);
      return side && { at: last.fromB, side };
    }
    const c = this.caretSide;
    const atCaret = last.fromA === last.toA && c && c.at === last.fromA && c.text === before.text;
    return atCaret ? { at: last.toB, side: c.side } : null;
  }

  /**
   * Writes the one span by which the host's text differs from `text`, once
   * the editor has settled from the host's last change: it is projected after
   * that wait, which an editor's render may have changed the DOM in.
   */
  private async writeSpan(text: string): Promise<void> {
    if (!(await this.settle())) return;
    const projection = project(this.element);
    const old = projection.text;
    if (old === text) return;
    const span = breakAtLineEnd(old, keepAdjacentSpaces(old, diffText(old, text), text));
    const restored = this.takeRemovedAtoms(span.from, span.insert);
    this.keepRemovedAtoms(projection, span.from, span.to);
    if (!span.insert.includes(ATOM_CHAR)) {
      await this.replace(span.from, span.to, span.insert, projection, this.sideAt(span.from, span.to, old));
    } else {
      await this.writeWithAtoms(span.from, span.to, span.insert, restored);
    }
  }

  /**
   * The wait before a span selects its range: until `WRITE_GAP_MS` have
   * passed since the host or the selection last changed, measured once, so a
   * page that keeps changing its DOM delays a span by `WRITE_GAP_MS` at most.
   * False once the write must stop.
   */
  private settle = async (): Promise<boolean> => {
    // A change made in this task has not reached the observer's callback yet.
    if (this.hostMutations.takeRecords().length > 0) this.lastChangeAt = performance.now();
    const left = this.lastChangeAt + WRITE_GAP_MS - performance.now();
    if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
    return this.canWrite();
  };

  /**
   * The wait between selecting a span's range and its first step, and between
   * two steps: a task (ADR 0008). Set by the Slate fixture: Slate takes a
   * selection and applies a step it took over when React renders, a task
   * later, and with only a microtask after the selection, `dw` on a bold word
   * deleted its first letter and `cw` the first of the word it changed
   * (tests/e2e/slate.spec.ts, "dw on a whole bold word", "x r cw inside the
   * bold run"; see `replaceDomRange`). Between two steps a microtask was
   * enough for the fixture's `J` under React 19.3 (the spike's `J`, under
   * React 18.3, duplicated the joined line and threw a React `removeChild`
   * error without a task), and ProseMirror reads each step in its
   * MutationObserver callback before the next (#52). False once the write
   * must stop.
   */
  private pause = async (): Promise<boolean> => {
    await nextTask();
    return this.canWrite();
  };

  /** Whether a write may go on: the Field is not destroyed and its host is still in the document. */
  private canWrite(): boolean {
    return !this.destroyed && this.element.isConnected;
  }

  private readonly pauses: Pauses = { step: this.pause, settle: this.settle };

  /**
   * The side of a boundary an insertion at `from` lands on: the Insert
   * caret's (`caretSide`), when the span inserts at it into the text the caret
   * was set in. Keys typed while a write or the caret settles are written
   * (`Session.typeWhileWriting`), and land where the caret is.
   */
  private sideAt(from: number, to: number, text: string): Side {
    return from === to ? this.caretSideAt(from, text, "after") : "after";
  }

  /**
   * Replaces the text from offset `from` to `to` with `insert` through
   * `replaceDomRange`, the offsets mapped through `projection` (a fresh one
   * by default) on `side` of a boundary between runs, the caret after a
   * paragraph break where the projection then puts the written text's end
   * (`caretFrom`).
   */
  private replace(
    from: number,
    to: number,
    insert: string,
    projection = project(this.element),
    side: Side = "after",
  ): Promise<boolean> {
    const edit = {
      from: projection.toDom(from, side),
      to: projection.toDom(to, side),
      text: insert,
      caretAfter: this.caretFrom(from),
    };
    return replaceDomRange(this.element, edit, this.pauses);
  }

  /**
   * Where a write that starts at offset `start` continues once it has written
   * `written` characters: the DOM point the projection gives that offset now,
   * after the editor's re-render (`replaceDomRange` puts the caret there after
   * a paragraph break). None past the text's end: the editor has not rendered
   * the break, and the caret stays where it is.
   */
  private caretFrom(start: number): (written: number) => DomPoint | null {
    return (written) => {
      const p = project(this.element);
      return start + written <= p.text.length ? p.toDom(start + written) : null;
    };
  }

  /** The Atoms in the text: each one's offset and the visible text a yank stores for it. */
  atoms(): { offset: number; text: string }[] {
    const projection = project(this.element);
    this.noteAtoms(projection);
    return projection.atoms.map((a) => ({ offset: a.offset, text: atomText(a.element) }));
  }

  /**
   * Remembers the Atoms between `from` and `to` before a write removes them.
   * The engine's history holds only their U+FFFC, so this is where an undo
   * finds the element again.
   */
  private keepRemovedAtoms(projection: Projection, from: number, to: number): void {
    for (const a of projection.atoms) {
      if (a.offset >= from && a.offset < to) this.keepRemovedAtom(a.element, a.offset);
    }
  }

  private keepRemovedAtom(element: Element, offset: number): void {
    this.removedAtoms.push({ html: element.outerHTML, offset });
    this.removedAtoms.splice(0, Math.max(0, this.removedAtoms.length - REMOVED_ATOMS_KEPT));
  }

  /**
   * The markup for each U+FFFC that `insert`, written at `from`, puts back:
   * the latest Atom removed at that U+FFFC's offset. An undo writes text back
   * where it was, every later change already undone, so the Atom removed
   * there is the one the U+FFFC stood for; a run of `x` removed each at the
   * same offset, and the undoes take them back newest first. A U+FFFC with no
   * Atom kept at its offset (a literal one, one past the limit) is
   * `undefined`, written as nothing, and the Field's text, not the mirror's,
   * then stands (a Controlled Field rewrite).
   */
  private takeRemovedAtoms(from: number, insert: string): (string | undefined)[] {
    const taken: (string | undefined)[] = [];
    for (let i = insert.indexOf(ATOM_CHAR); i >= 0; i = insert.indexOf(ATOM_CHAR, i + 1)) {
      let k = this.removedAtoms.length - 1;
      while (k >= 0 && this.removedAtoms[k]!.offset !== from + i) k--;
      taken.push(k < 0 ? undefined : this.removedAtoms.splice(k, 1)[0]!.html);
    }
    return taken;
  }

  /**
   * Writes `insert` over `from`..`to`, each U+FFFC as the next of `atoms`
   * (`undefined`: nothing). Each part is a step of its own, after a pause,
   * and re-projects the host the editor may have changed meanwhile.
   */
  private async writeWithAtoms(
    from: number,
    to: number,
    insert: string,
    atoms: (string | undefined)[],
  ): Promise<void> {
    const [first, ...rest] = insert.split(ATOM_CHAR);
    let started = false;
    if (first || from !== to) {
      started = true;
      await this.replace(from, to, first!);
    }
    let at = from + first!.length;
    for (const [i, part] of rest.entries()) {
      const html = atoms[i];
      if (html) {
        if (started && !(await this.pause())) return;
        started = true;
        if (await this.insertAtom(at, html)) at++;
      }
      if (!part) continue;
      if (started && !(await this.pause())) return;
      started = true;
      await this.replace(at, at, part);
      at += part.length;
    }
  }

  /**
   * Puts an Atom's element back at offset `at` through `insertHTML`, with a
   * marker character after it while it lands: Chrome moves a non-editable
   * element inserted at the end of a block out of that block, and leaves the
   * caret inside it, where no later editing command applies. The restore is
   * offered to the page first (`offerRestore`); a page that takes it over
   * gets neither the marker nor `insertHTML`, and the U+FFFC stands for
   * whatever it did (Lexical: nothing, so `u` restores the text without the
   * Atom, #62), which the Session folds like a Controlled Field rewrite. The
   * marker is typed and deleted by the browser's own commands, never offered
   * to the page (`insertMarker`): an editor that took an offered `insertText`
   * into its model would keep it there.
   */
  private async insertAtom(at: number, html: string): Promise<boolean> {
    const here = project(this.element).toDom(at);
    selectDom(this.element, here, here);
    settleEditor(this.element);
    if (!(await this.pause())) return false;
    if (offerRestore(this.element, html)) return false;
    if (!(await this.pause())) return false;
    const caret = project(this.element).toDom(at);
    selectDom(this.element, caret, caret);
    insertMarker(this.element, MARKER);
    if (!(await this.pause())) return false;
    const before = project(this.element).toDom(at);
    selectDom(this.element, before, before);
    insertAtomHtml(html);
    if (!(await this.pause())) return false;
    const p = project(this.element);
    if (p.text[at + 1] === MARKER) {
      selectDom(this.element, p.toDom(at + 1), p.toDom(at + 2));
      deleteMarker(this.element);
    }
    return project(this.element).text[at] === ATOM_CHAR;
  }

  getSelection(): FieldSelection {
    // The editor may have put its stale selection back before the browser
    // announced it: the key being handled reads VimText's, not that one.
    this.holdSelection();
    const sel = readDomSelection(this.element);
    if (!sel) return { ...this.lastSelection };
    const projection = project(this.element);
    this.lastSelection = {
      anchor: projection.fromDom(sel.anchor.node, sel.anchor.offset),
      head: projection.fromDom(sel.focus.node, sel.focus.offset),
    };
    return { ...this.lastSelection };
  }

  /**
   * An Insert caret (`insertCaret`, collapsed) on a boundary between two runs
   * of text goes on the side the owner decision on #63 names: the side that
   * held the text the last write deleted there, or with nothing deleted the
   * side before it, as native typing there would. Slate types into the leaf
   * of the selection, and a write of keys typed while the caret settles lands
   * on the same side (`sideAt`). Any other selection maps a boundary to the
   * start of the run after it.
   */
  setSelection(anchor: number, head: number, insertCaret = false): void {
    const projection = project(this.element);
    const len = projection.text.length;
    const a = Math.max(0, Math.min(len, anchor));
    const h = Math.max(0, Math.min(len, head));
    this.lastSelection = { anchor: a, head: h };
    const before = this.held;
    this.held = null;
    const side = insertCaret && a === h ? this.caretSideAt(a, projection.text, "before") : "after";
    this.caretSide = insertCaret ? { at: a, side, text: projection.text } : null;
    // A selection set inside a blurred host focuses it (docs/engine-seams.md,
    // Editing commands and events): it would take focus from the command
    // line, which closes on blur. The render on focus sets it.
    if (!this.hasFocus()) return;
    selectDom(this.element, projection.toDom(a, side), projection.toDom(h, side));
    const earlier =
      before && before.text === projection.text
        ? [{ anchor: before.anchor, head: before.head }, ...before.earlier].slice(0, HELD_EARLIER)
        : [];
    this.held = { anchor: a, head: h, side, text: projection.text, earlier };
    // The editor takes the cursor into its model now, as after a write step: it
    // lands a task or more after the write (ADR 0008). Without this the
    // ProseMirror e2e intermittently ended with a collapsed selection and an
    // input rule that never ran (#52; cause not pinned down).
    settleEditor(this.element);
  }

  /**
   * The side `caretSide` records for offset `at` in `text`, or `otherwise`:
   * an Insert caret's (`otherwise` before) and an insertion written at it
   * (`sideAt`, `otherwise` after) read the same record.
   */
  private caretSideAt(at: number, text: string, otherwise: Side): Side {
    const c = this.caretSide;
    return c && c.at === at && c.text === text ? c.side : otherwise;
  }

  /**
   * Selects the held selection again, once, when the host's selection has
   * moved back to one VimText set before it, the text unchanged and nobody
   * acting: the editor put a stale selection back (docs/engine-seams.md,
   * "Slate puts a stale selection back over a cursor move"). Slate takes
   * VimText's cursor late, and the render of what it took puts that cursor
   * back over the one VimText set meanwhile; read back, `G` then `iZ` typed
   * the `Z` nowhere (#64). Any other move is the page's own (a caret it
   * places), and stands; and once only, so an editor that insists has the
   * last word.
   */
  private holdSelection(): void {
    const held = this.held;
    if (!held || this.writing || this.destroyed) return;
    const sel = readDomSelection(this.element);
    const projection = project(this.element);
    if (!sel || projection.text !== held.text) {
      this.held = null;
      return;
    }
    const anchor = projection.fromDom(sel.anchor.node, sel.anchor.offset);
    const head = projection.fromDom(sel.focus.node, sel.focus.offset);
    if (anchor === held.anchor && head === held.head) return;
    const stale = held.earlier.some((e) => e.anchor === anchor && e.head === head);
    this.held = null;
    if (!stale) return;
    selectDom(this.element, projection.toDom(held.anchor, held.side), projection.toDom(held.head, held.side));
    settleEditor(this.element);
  }

  /** The box the Normal-mode Cursor is drawn over at `offset` (ADR 0009; `cursorBoxAt`). */
  cursorBox(offset: number): DOMRect | null {
    return cursorBoxAt(this.element, project(this.element), offset);
  }

  /**
   * Whether the selection VimText set is still settling: nobody has acted
   * since, and the host last changed less than `WRITE_GAP_MS` ago, the gap
   * after which a write takes the editor to have caught up. Slate takes a
   * selection late, and a native `beforeinput` before React has rendered what
   * it took is applied at the selection it took, not the DOM's: `G` then
   * `iZ` typed fast replaced the `l` of `last line` (docs/engine-seams.md,
   * "Slate takes a selection late"; #64).
   */
  selectionSettling(): boolean {
    return this.held !== null && performance.now() - this.lastChangeAt < WRITE_GAP_MS;
  }

  /**
   * The element that takes focus for this Field: the host itself, or for a
   * host nested in an editable root (a Notion block, #69) that root, since a
   * nested editable is never focused itself. Such a Field has focus while the
   * root does and the caret is inside it.
   */
  private focusTarget(): HTMLElement {
    let root = this.element;
    while (root.parentElement?.isContentEditable) root = root.parentElement;
    return root;
  }

  get nested(): boolean {
    return this.focusTarget() !== this.element;
  }

  hasFocus(): boolean {
    const target = this.focusTarget();
    if (!target.matches(":focus")) return false;
    return target === this.element || readDomSelection(this.element) !== null;
  }

  /**
   * A host nested in an editable root takes focus by its last selection going
   * back inside it: focusing the root alone leaves the caret at the root's
   * start, outside the Field, which then has no focus by `hasFocus` and whose
   * focus event resolves to the root (#97). A selection set inside a blurred
   * root focuses it, and that focus event finds the caret already in the
   * Field (docs/engine-seams.md, "Selection and focus"). The selection is
   * only what takes the focus: the Session's render on that focus sets the
   * one the Field keeps, through `setSelection`.
   */
  focus(): void {
    const target = this.focusTarget();
    // A root that has focus holds the caret where the person put it, in this Field or another.
    if (target !== this.element && !target.matches(":focus")) {
      const projection = project(this.element);
      const { anchor, head } = this.lastSelection;
      selectDom(this.element, projection.toDom(anchor), projection.toDom(head));
    }
    target.focus({ preventScroll: true });
  }

  /**
   * A host's selection outlives its focus: a Normal-mode cursor would stay
   * drawn over a character of an editor VimText has left (#65). It becomes a
   * caret first, at `caret`, so focusing the host again resumes there; the
   * editor takes the caret into its model before the blur, and has no
   * one-character selection to put back.
   */
  blur(caret: number): void {
    this.held = null;
    const focused = this.hasFocus();
    this.selectCaret(caret);
    if (!focused) this.selectCaretOverFocusRender(caret);
    settleEditor(this.element);
    this.focusTarget().blur();
  }

  /**
   * Selects the caret again after selecting it in a blurred host focused the
   * host: the focus event fired during that call, and the Session's focus
   * handler drew the Normal cursor over the caret (docs/engine-seams.md,
   * "Leaving a contenteditable Field"). The host is blurred here when the
   * page took focus from it in answer to the engine's re-focus, before the
   * deferred blur ran.
   */
  private selectCaretOverFocusRender(caret: number): void {
    this.selectCaret(caret);
  }

  private selectCaret(offset: number): void {
    const projection = project(this.element);
    const at = projection.toDom(Math.max(0, Math.min(projection.text.length, offset)));
    selectDom(this.element, at, at);
  }

  visibleLineCount(): number {
    const cs = getComputedStyle(this.element);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2 || 16;
    const visible = Math.min(this.element.clientHeight, window.innerHeight);
    const inner = visible - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    return Math.max(1, Math.floor(inner / lh));
  }

  refuseNativeBreaks(when: () => boolean): () => void {
    const win = this.element.ownerDocument.defaultView;
    if (!this.singleLine || !win) return () => {};
    // On the window, bubbling: the page's own listeners have had the event
    // first, so an editor that handles the break itself still does.
    const refuse = (e: Event) => {
      const type = (e as InputEvent).inputType;
      if (!e.isTrusted || e.defaultPrevented) return;
      if (type !== "insertParagraph" && type !== "insertLineBreak") return;
      if (!e.composedPath().includes(this.element) || !when()) return;
      e.preventDefault();
    };
    win.addEventListener("beforeinput", refuse);
    return () => win.removeEventListener("beforeinput", refuse);
  }

  onInput(handler: () => void): () => void {
    this.inputHandlers.add(handler);
    return () => this.inputHandlers.delete(handler);
  }

  /** The host's base font: display-line motions approximate on mixed fonts (DESIGN.md accepted limitations). */
  wrappingStyle(): WrappingStyle {
    const cs = getComputedStyle(this.element);
    const contentWidth = this.element.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return {
      font: cs.font,
      letterSpacing: cs.letterSpacing,
      lineHeight: cs.lineHeight,
      contentWidth: Math.max(0, contentWidth),
      whiteSpace: "pre-wrap",
      wordBreak: cs.wordBreak,
      overflowWrap: cs.overflowWrap,
      tabSize: cs.tabSize,
    };
  }

  isConnected(): boolean {
    return this.element.isConnected;
  }

  destroy(): void {
    this.destroyed = true;
    this.hostMutations.disconnect();
    const doc = this.element.ownerDocument;
    doc.removeEventListener("selectionchange", this.onSelectionChange);
    doc.defaultView?.removeEventListener("keydown", this.release);
    for (const type of PERSON_SELECTS) doc.removeEventListener(type, this.release, { capture: true });
    this.element.removeEventListener("input", this.handleInput);
    this.inputHandlers.clear();
  }
}
