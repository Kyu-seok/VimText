/**
 * The CSS a textarea or input lays its text out by, copied onto a measuring
 * copy of it: font, spacing, padding, wrapping, direction and alignment. The
 * copy lives under a host that resets every property (`all: initial`), so
 * anything left out takes its initial value there, not the control's.
 */
const LAYOUT = [
  "font-family",
  "font-size",
  "font-style",
  "font-variant",
  "font-weight",
  "font-stretch",
  "font-kerning",
  "font-feature-settings",
  "font-variation-settings",
  "text-rendering",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-transform",
  "text-indent",
  "text-align",
  "tab-size",
  "direction",
  "unicode-bidi",
  "white-space",
  "overflow-wrap",
  "word-break",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
] as const;

/**
 * The box, in the frame's viewport, of the character at `offset` of a
 * textarea or input as the control lays it out (one place wide, a zero-width
 * one, at a line's end): neither has an API for it, so a copy of the control's
 * text is laid out in `scratch` with the control's own layout CSS and content
 * width, the character at `offset` in a span of its own, and the span's place
 * is moved onto the control's padding box, scrolled as the control is. The
 * text after the character is in the copy too: it decides where a word wraps
 * and where a line ends under `text-align`. An input's one line is centred top
 * to bottom in its box, as Chromium lays it out, and never wraps. `scratch` is
 * VimText's own (the Status Line's shadow root), so the page's observers never
 * see the copy.
 */
export function textCaretBox(
  el: HTMLTextAreaElement | HTMLInputElement,
  offset: number,
  scratch: Node,
): DOMRect | null {
  const cs = getComputedStyle(el);
  const copy = document.createElement("div");
  for (const p of LAYOUT) copy.style.setProperty(p, cs.getPropertyValue(p));
  const singleLine = el instanceof HTMLInputElement;
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  Object.assign(copy.style, {
    position: "fixed",
    left: "-100000px",
    top: "0",
    visibility: "hidden",
    border: "0",
    margin: "0",
    boxSizing: "content-box",
    width: `${Math.max(0, el.clientWidth - padX)}px`,
    height: "auto",
    ...(singleLine ? { whiteSpace: "pre", paddingTop: "0", paddingBottom: "0" } : {}),
  });
  const text = el.value;
  const char = document.createElement("span");
  const onChar = offset < text.length && text[offset] !== "\n";
  // A line's end, or a line break, holds a zero-width place where the caret goes.
  char.textContent = onChar ? text[offset]! : "​";
  copy.append(text.slice(0, offset), char, text.slice(onChar ? offset + 1 : offset));
  scratch.appendChild(copy);
  try {
    const at = char.getBoundingClientRect();
    const origin = copy.getBoundingClientRect();
    if (origin.width === 0 && origin.height === 0) return null;
    const box = el.getBoundingClientRect();
    const left = box.left + el.clientLeft + (at.left - origin.left) - el.scrollLeft;
    const top = singleLine
      ? box.top + el.clientTop + (el.clientHeight - origin.height) / 2 + (at.top - origin.top)
      : box.top + el.clientTop + (at.top - origin.top) - el.scrollTop;
    return new DOMRect(left, top, at.width, at.height);
  } finally {
    copy.remove();
  }
}
