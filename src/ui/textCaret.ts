/**
 * The CSS a textarea or input lays its text out by, copied onto a measuring
 * copy of it: box, font, spacing and wrapping.
 */
const LAYOUT = [
  "font-family",
  "font-size",
  "font-style",
  "font-variant",
  "font-weight",
  "font-stretch",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-transform",
  "text-indent",
  "tab-size",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
] as const;

/**
 * The box, in the frame's viewport, of the character at `offset` of a
 * textarea or input as the control lays it out (one `0` wide past the text's
 * end): neither has an API for it, so a copy of the control's text up to
 * `offset` is laid out in `scratch` with the control's font, padding, content
 * width and wrapping, and the place it ends is moved onto the control's
 * padding box, scrolled as the control is. `scratch` is VimText's own (the
 * Status Line's shadow root), so the page's observers never see the copy.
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
    whiteSpace: singleLine ? "pre" : "pre-wrap",
    overflowWrap: singleLine ? "normal" : "break-word",
  });
  const text = el.value;
  copy.textContent = text.slice(0, offset);
  const char = document.createElement("span");
  // A line's end, or a line break, holds a zero-width place where the caret goes.
  char.textContent = offset < text.length && text[offset] !== "\n" ? text[offset]! : "​";
  copy.appendChild(char);
  scratch.appendChild(copy);
  try {
    const at = char.getBoundingClientRect();
    const origin = copy.getBoundingClientRect();
    if (origin.width === 0 && origin.height === 0) return null;
    const box = el.getBoundingClientRect();
    const left = box.left + el.clientLeft + (at.left - origin.left) - el.scrollLeft;
    const top = box.top + el.clientTop + (at.top - origin.top) - el.scrollTop;
    return new DOMRect(left, top, at.width, at.height);
  } finally {
    copy.remove();
  }
}
