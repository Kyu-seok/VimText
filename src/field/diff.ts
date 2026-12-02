/** The one span that differs between two texts, as the bounds of their common prefix and suffix. */
export interface TextDiff {
  /** Length of the common prefix: where the change starts in both texts. */
  start: number;
  /** End of the changed span in `oldText`. */
  endOld: number;
  /** End of the changed span in `newText`. */
  endNew: number;
}

/** Narrows the edit that turns `oldText` into `newText` to a single replacement, the way a diff of one change would. */
export function diffText(oldText: string, newText: string): TextDiff {
  let start = 0;
  const max = Math.min(oldText.length, newText.length);
  while (start < max && oldText.charCodeAt(start) === newText.charCodeAt(start)) start++;
  let endOld = oldText.length;
  let endNew = newText.length;
  while (
    endOld > start &&
    endNew > start &&
    oldText.charCodeAt(endOld - 1) === newText.charCodeAt(endNew - 1)
  ) {
    endOld--;
    endNew--;
  }
  return { start, endOld, endNew };
}

/**
 * `diffText` for typing, which ends at the caret. Where the same characters
 * stand on both sides of an insertion or a deletion the texts alone do not say
 * which of them it was, and `diffText` takes the last: a line typed above one
 * of the same indent (`\n  x` before `\n  y`) reads as `x\n  `. The span is
 * moved back toward `caret`, the caret in `newText`, while it still holds the
 * same characters: an insertion until it ends at the caret, or as near after
 * it as it gets (an editor's closing bracket stands after the caret), a
 * deletion until it is at the caret. A span that does not reach the caret
 * stays `diffText`'s.
 */
export function diffTextAtCaret(oldText: string, newText: string, caret: number): TextDiff {
  const d = diffText(oldText, newText);
  const inserted = d.endOld === d.start;
  if (inserted === (d.endNew === d.start)) return d; // a replacement has one place
  // The text that holds the span, and the span's end in it.
  const text = inserted ? newText : oldText;
  let start = d.start;
  let end = inserted ? d.endNew : d.endOld;
  const stop = inserted ? end - caret : start - caret;
  for (let moved = 0; moved < stop && start > 0 && text[start - 1] === text[end - 1]; moved++) {
    start--;
    end--;
  }
  if (start === d.start || caret < start || (inserted ? caret > end : caret !== start)) return d;
  const back = d.start - start;
  return { start, endOld: d.endOld - back, endNew: d.endNew - back };
}

/** One changed span: `fromOld`..`toOld` of the old text became `fromNew`..`toNew` of the new one. */
export interface Hunk {
  fromOld: number;
  toOld: number;
  fromNew: number;
  toNew: number;
}

/** Above this many line pairs to compare, `diffHunks` gives the one span `diffText` does. */
const MAX_LINE_PAIRS = 1_000_000;

/**
 * The spans that differ between two texts, in order and apart from one
 * another: the lines both texts share (a longest common subsequence) are left
 * out, and each run of changed lines is narrowed like `diffText`. Several
 * changes made at once (two `dd` far apart) are then written as several small
 * edits, never as one that rewrites the unchanged lines between them, an
 * Atom's among them. A run with as many lines on each side, lines changed in
 * place (`>` or a blockwise Insert over several lines), is narrowed line by
 * line, so no span crosses a line break both texts keep: written as one, from
 * a line's start to the next line's, Slate kept the break the span replaced
 * and the span's own break added a block (#149).
 */
export function diffHunks(oldText: string, newText: string): Hunk[] {
  const a = oldText.split("\n");
  const b = newText.split("\n");
  // Shared first and last lines need no search; they stay matched.
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf])
    suf++;
  const n = a.length - suf;
  const m = b.length - suf;
  if ((n - pre) * (m - pre) > MAX_LINE_PAIRS) {
    const d = diffText(oldText, newText);
    return [{ fromOld: d.start, toOld: d.endOld, fromNew: d.start, toNew: d.endNew }];
  }
  /** Where each line starts. */
  const starts = (lines: string[]) => {
    const at = [0];
    for (const line of lines) at.push(at[at.length - 1]! + line.length + 1);
    return at;
  };
  const startA = starts(a);
  const startB = starts(b);
  // lcs[i - pre][j - pre]: how many lines a[i..n) and b[j..m) share, in order.
  const lcs = Array.from({ length: n - pre + 1 }, () => new Array<number>(m - pre + 1).fill(0));
  for (let i = n - pre - 1; i >= 0; i--) {
    for (let j = m - pre - 1; j >= 0; j--) {
      lcs[i]![j] =
        a[pre + i] === b[pre + j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const common = (i: number, j: number) => lcs[i - pre]![j - pre]!;
  const hunks: Hunk[] = [];
  const narrow = (fromOld: number, toOld: number, fromNew: number, toNew: number) => {
    const d = diffText(oldText.slice(fromOld, toOld), newText.slice(fromNew, toNew));
    if (d.start === d.endOld && d.start === d.endNew) return;
    hunks.push({
      fromOld: fromOld + d.start,
      toOld: fromOld + d.endOld,
      fromNew: fromNew + d.start,
      toNew: fromNew + d.endNew,
    });
  };
  /** The run of unmatched lines `a[i0..i1)` and `b[j0..j1)`. */
  const close = (i0: number, i1: number, j0: number, j1: number) => {
    if (i1 - i0 === j1 - j0) {
      for (let k = 0; k < i1 - i0; k++)
        narrow(
          startA[i0 + k]!,
          startA[i0 + k]! + a[i0 + k]!.length,
          startB[j0 + k]!,
          startB[j0 + k]! + b[j0 + k]!.length,
        );
      return;
    }
    // From the end of the shared line before the run to the start of the one
    // after it, the newlines between included.
    narrow(
      i0 > 0 ? startA[i0]! - 1 : 0,
      i1 < a.length ? startA[i1]! : oldText.length,
      j0 > 0 ? startB[j0]! - 1 : 0,
      j1 < b.length ? startB[j1]! : newText.length,
    );
  };
  let i = pre;
  let j = pre;
  // Where the run of unmatched lines being walked starts.
  let i0 = pre;
  let j0 = pre;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      close(i0, i, j0, j);
      i++;
      j++;
      i0 = i;
      j0 = j;
    } else if (j < m && (i === n || common(i, j + 1) >= common(i + 1, j))) {
      j++;
    } else {
      i++;
    }
  }
  close(i0, n, j0, m);
  return hunks;
}
