import { describe, it, expect, afterEach } from "vitest";
import { textCaretBox } from "../../src/ui/textCaret";

/**
 * `textCaretBox` against Chromium's own layout of the control: the caret
 * position `caretPositionFromPoint` finds at the box's centre is the offset's,
 * or the one after it (the centre of a character is nearer its far edge as
 * often as its near one). A box placed on the wrong line or the wrong side
 * finds another offset.
 */

const cleanup: Array<() => void> = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

function mount<T extends HTMLTextAreaElement | HTMLInputElement>(
  tag: "textarea" | "input",
  css: string,
  value: string,
  attrs: Record<string, string> = {},
): T {
  const el = document.createElement(tag) as T;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.style.cssText = `position:fixed; left:20px; top:20px; margin:0; font:14px/1.4 monospace; ${css}`;
  el.value = value;
  document.body.appendChild(el);
  cleanup.push(() => el.remove());
  return el;
}

/** VimText's own scratch place, as the Status Line's shadow root is: the host resets every property. */
function scratch(): ShadowRoot {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = ":host { all: initial !important; }";
  root.appendChild(style);
  document.documentElement.appendChild(host);
  cleanup.push(() => host.remove());
  return root;
}

/** The caret offset Chromium finds at the centre of `textCaretBox`'s box for `offset`. */
function offsetAtBox(el: HTMLTextAreaElement | HTMLInputElement, offset: number): number | null {
  const box = textCaretBox(el, offset, scratch());
  if (!box) return null;
  const at = (
    document as Document & {
      caretPositionFromPoint(x: number, y: number): { offsetNode: Node; offset: number } | null;
    }
  ).caretPositionFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return at?.offsetNode === el ? at.offset : null;
}

function expectBoxOn(el: HTMLTextAreaElement | HTMLInputElement, offset: number): void {
  expect([offset, offset + 1]).toContain(offsetAtBox(el, offset));
}

describe("a character's box in a textarea or input, as the control lays it out", () => {
  it("on the first line of a textarea", () => {
    const ta = mount<HTMLTextAreaElement>("textarea", "width:200px; height:80px", "one two three");
    expectBoxOn(ta, 4);
  });

  it("at the start of a word the textarea wrapped onto the next line", () => {
    // Only "aaa bbbb" fits a line: the whole word goes to the second.
    const ta = mount<HTMLTextAreaElement>("textarea", "width:90px; height:80px", "aaa bbbbbbbb ccc");
    expectBoxOn(ta, 4);
    expectBoxOn(ta, 8);
  });

  it("on a long line of a textarea that does not wrap, scrolled to its end", () => {
    const text = "x".repeat(80) + "\nshort";
    const ta = mount<HTMLTextAreaElement>("textarea", "width:200px; height:80px", text, { wrap: "off" });
    ta.scrollLeft = ta.scrollWidth;
    expectBoxOn(ta, 78);
  });

  it("in a textarea that breaks words anywhere", () => {
    const ta = mount<HTMLTextAreaElement>(
      "textarea",
      "width:90px; height:80px; word-break:break-all",
      "aaa bbbbbbbbbbbb",
    );
    expectBoxOn(ta, 12);
  });

  it("in a right-to-left textarea", () => {
    const ta = mount<HTMLTextAreaElement>(
      "textarea",
      "width:200px; height:80px; direction:rtl",
      "one two three",
    );
    expectBoxOn(ta, 4);
  });

  it("in a right-aligned input", () => {
    const input = mount<HTMLInputElement>("input", "width:200px; text-align:right", "12.50");
    expectBoxOn(input, 2);
  });

  it("in an input taller than its line, its text centred top to bottom", () => {
    const input = mount<HTMLInputElement>("input", "width:200px; height:60px", "hello world");
    expectBoxOn(input, 6);
  });

  it("at the end of an input scrolled to its end", () => {
    const input = mount<HTMLInputElement>("input", "width:120px", "x".repeat(60));
    input.scrollLeft = input.scrollWidth;
    expectBoxOn(input, 59);
  });
});
