# VimText — Design

Vim modal editing for the text fields of ordinary web pages, in place, with no
native host. Vocabulary is defined in [GLOSSARY.md](GLOSSARY.md); the engine
decision is recorded in [docs/adr/0001](docs/adr/0001-reuse-codemirror-vim-engine.md), the
contenteditable model in [docs/adr/0007](docs/adr/0007-contenteditable-is-plain-text-written-through-editing-commands.md).

## Positioning

- Install from the Web Store and go. No native messaging host (that niche is Firenvim's).
- Edits the page's own Field in place. No replacement editor widget (that niche is wasavi/Vimput's).
- Chrome first, WebExtension-portable (only `chrome.storage` and standard MV3 APIs).
- **Baseline = Vim** as documented in `:help`. Plugin behaviour (surround, targets) is opt-in and never part of "is it Vim".

## Scope

| Surface                                                 | Status                                                                                                                              |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `<textarea>`                                            | first-class, M1                                                                                                                     |
| `<input>` text/search/url/email/tel (Single-line Field) | first-class, M2                                                                                                                     |
| contenteditable (Gmail, Slack, Notion, …)               | first-class, M4 (one Field per editing host, ADR 0007)                                                                              |
| contenteditable inside a closed shadow root             | never (unreachable)                                                                                                                 |
| password/number/date/color/file inputs                  | never                                                                                                                               |
| canvas editors (Google Docs)                            | impossible, out of scope                                                                                                            |
| code editors with their own text model (Monaco)         | the Monaco Field behind its setting, on unless switched off (ADR 0010, ADR 0011); stood down where Monaco stays out of reach (#111) |

## Architecture

```
src/
  engine/        @replit/codemirror-vim on a hidden CodeMirror 6 view (the "mirror")
  field/         Field abstraction + TextareaField (M1/M2), ContentEditableField (M4)
  bridge/        sync: Field <-> mirror, key routing, ownership rules, self-heal
  ui/            Status Line (shadow root): mode, pending keys, recording, command line, messages
  settings/      Site Policy, vimrc, Plugin toggles (storage.sync); Session State (storage.session)
  plugins/       surround, targets — engine commands via define*/_mapCommand, reached through
                 the bridge's Plugin key hook (ADR 0006), never a fork
  content.ts     entry: capture-phase keydown → bridge
popup/ options/  plain HTML + TS
tests/           Vitest browser mode (sync layer) · Vitest in Node (repo-wide consistency checks) ·
                 Playwright e2e (unpacked extension, fixtures)
```

**Engine.** `@replit/codemirror-vim` (engine `@replit/codemirror-vim-core`) pinned to an
exact version. Keys are fed with `Vim.handleKey`. The mirror is an offscreen CodeMirror 6
view in VimText's shadow root, styled with the Field's computed font/width/padding/wrapping
so display-line motions (`gj`/`gk`) approximately match. Own-adapter over the Field is the
documented escape hatch (ADR 0001).

**Ownership of text, by Mode.**

- _Insert_: the real Field owns typing (IME, autocomplete, site handlers all native). The
  mirror follows via `input` events. VimText intercepts only the mode-switch keys (`Esc`,
  `Ctrl+[`) and a whitelist of Vim insert keys: `Ctrl-o`, `Ctrl-r {reg}`, `Ctrl-d`, `Ctrl-u`,
  and `Ctrl-t` and `Ctrl-w` where the platform lets a page see them. `Ctrl-t` and `Ctrl-d`
  indent and unindent the line (#141). While the engine is waiting for the rest
  of a whitelisted key (the register after `Ctrl-r`), the keys that complete it are its too.
  A Monaco Field (ADR 0010) has no `input` event to follow: the mirror takes what Monaco
  wrote, its closed brackets, indents and accepted suggestions with it, when the next key
  VimText takes reads the Field, Esc at the latest, as one change of the Insert's undo step
  (#120). That Esc also closes Monaco's suggestion popup, which Monaco's own Esc would have.
  In a blockwise Insert (`<C-v>` then `I`, `A`, `c`) the Field types on the block's first
  line and the mirror puts the same change in on every line of the block, which the render
  writes into the Field as it is typed (docs/engine-seams.md, "Blockwise Insert").
- _Every other Mode_ (Normal, Visual ×3, Replace, Command-line): the engine owns the text.
  VimText writes through to the Field with the native value setter + synthetic `input`
  event (framework-safe; React/Vue-controlled inputs keep our edits).
- _Self-heal_: before dispatching any key in a non-Insert Mode, compare Field value +
  selection with the mirror; if they differ, reset the mirror from the Field as one undoable
  change. The Field is the truth whenever they disagree.
- _Controlled Fields_: right after every write, the bridge re-reads the Field. If the page
  rewrote the value synchronously (React controlled component, mask, uppercase filter), the
  rewrite is synced into the mirror joined to the undo step of the change that provoked it,
  cursor at the page's caret clipped to the line. A render whose Field no longer holds the
  text the bridge last wrote does not write at all: it resyncs from the Field and the engine's
  pending change is dropped. Rewrites that arrive later (a page that reformats in a
  `setTimeout`) fire `input` on their own and sync as separate undo steps. Programmatic value
  changes that fire no event are picked up by the self-heal on the next key; no polling.
- _Synthetic input events_: a write dispatches the `input` event Chrome would for the same
  edit, from a diff of old and new text: `insertText` with `data` for an insertion or
  replacement, `deleteContentBackward` for a deletion. No `beforeinput` (M2 decision; a page
  that cancelled it would simply win under self-heal).

**Undo.** `u` / `Ctrl-r` use the engine's history, grouped per Vim change. Native undo is
left alone in Insert mode; in other Modes the browser's undo/redo shortcuts (`Cmd/Ctrl+Z`,
`Cmd+Shift+Z`, `Ctrl+Y`) are swallowed so the page's history never diverges from the
engine's. One history.

**Single-line Fields.** The mirror of a Single-line Field never holds a newline. After any
engine dispatch that leaves one (linewise `p`, `:put`, `Ctrl-r` with a multi-line register,
`:s/x/\r/`) the bridge strips it, exactly as the input's own value sanitization would, in a
change joined to the same undo step. `j k gg G Ctrl-d Ctrl-u` are already no-ops on a
one-line document by engine semantics; only `o`/`O` need policy (rule 7).

**Key Policy in non-Insert Modes** (capture phase on the Field). These rows are decided
before the engine sees the key, so a vimrc mapping (`nnoremap <CR> …`, `nnoremap o …`) never
reaches them:

1. Keys the engine knows: consumed.
2. Printable keys the engine doesn't know: swallowed (Vim beeps).
3. Cmd/Ctrl combos the engine doesn't bind: Pass-through (Cmd+C/V/X, Cmd/Ctrl+Enter, Cmd+W, Cmd+L…), except the undo/redo shortcuts above.
   The Field is read once the page has answered the key, as the next key would read it: a
   caret the answer moved ends a Visual selection then, not at the next key (#148).
4. `Tab`/`Shift+Tab`: Pass-through (focus navigation).
5. `Esc`/`Ctrl+[` while already in Normal: Pass-through (lets site modals close on 2nd press).
6. `Enter` on a Single-line Field in plain Normal (no pending count or operator): Pass-through
   (submits). In a textarea it is the Vim motion. The page's keydown handler runs; on a
   contenteditable Single-line Field the browser's own default edit for it (a trusted
   `beforeinput` of `insertParagraph` or `insertLineBreak` the page did not cancel) is
   cancelled, as an `<input>` inserts nothing on Enter (#51).
7. `o`/`O` on a Single-line Field in Normal: swallowed as a Vim beep, pending count cleared.
   Visual-mode `o`/`O` (other end of the selection) keep working.

A plain `Enter` the engine reports unhandled in Normal or Visual (a failed motion such as
`d<CR>` on the last line) is swallowed on every Field, so a half-typed command never submits
a form or inserts a newline. Cmd/Ctrl+Enter stay row-3 Pass-through.

**Lifecycle.** Engine + mirror are created lazily on Activation (first `Esc`/`Ctrl+[`
while focused; on focus itself only under Start Mode Normal), never on focus under Start
Mode Insert. They live while the element stays in the DOM; refocusing
resumes the last Mode. Element removed → destroyed (marks and undo gone), promptly, via a
`MutationObserver` on the document that runs only while a Session exists (it also watches
the shadow root of a Field that lives in one, since records from inside a shadow tree never
reach the document). A framework
re-mount (React key change, conditional render) is a new element and therefore a new Field:
fresh Session, Start Mode per Site Policy, even when the id is the same. An element that
stops qualifying (type changed to password, `readonly`, `disabled`) is destroyed the same
way; a password input revealed as `type="text"` is an ordinary Single-line Field.

**Status Line.** Shadow-rooted strip at the edge of an activated Field: Mode,
pending keys, `recording @q`, the command line for `:` `/` `?`, engine messages
(e.g. `E486`). Never shown on a Field that was not activated; dim `-- INSERT --` after
activation. No page-level bar. It sits below the Field when the strip fits in the
viewport there and above it otherwise, so a Field flush with the bottom of a short
iframe keeps a visible strip. A Field taller than the viewport (a Gmail body, a long
answer) gets the strip pinned to the bottom edge of the viewport, spanning the Field's
horizontal extent, for as long as the Field is on screen (M4, every Field type). Once the Field's
bottom edge is in view the strip rides up with it, just below the Field, rather than
floating over the page beneath. A Field in an iframe gets its Status Line in that frame's
own document, never in the top page (no cross-frame rendering). A Field inside a top-layer
element (a modal `<dialog>`, an open popover, a fullscreen element) gets its Status Line
host, and with it the drawn Cursor, in the top layer too, where no z-index reaches (#77):
the host becomes a child of that element, shown as a `popover="manual"` element, and is
raised again when the page opens another top-layer element while the Field keeps focus.
Inside the element because a modal dialog makes everything outside it inert, the command
line included. A Field outside the top layer keeps its host a plain child of the root
element. Not seen, so not raised over until the Field is focused again: a popover opened
inside a shadow root (its `toggle` event does not leave the root). Fullscreen is covered by the same rule and has no test.
A Field that is itself the top-layer element (an editable `<dialog>`) cannot hold the
host: it stays under the root element as a popover, painted over the Field, and under a
modal one its command line takes no focus.

**Status Line Style** (#164). How much of the page the Status Line covers, one global
setting (not part of a Site Policy); the default is Compact.

| State                                                  | Strip      | Compact                     | Minimal |
| ------------------------------------------------------ | ---------- | --------------------------- | ------- |
| Insert                                                 | strip, dim | nothing                     | nothing |
| Insert or Replace while recording                      | strip      | badge `● REC @q`            | strip   |
| Normal, Visual, Replace                                | strip      | badge (`NORMAL`, `VISUAL`…) | nothing |
| Normal or Visual while recording                       | strip      | badge `NORMAL ● REC @q`     | strip   |
| Pending keys (`d2`, `"a`)                              | strip      | strip                       | nothing |
| `:` `/` `?` command line                               | strip      | strip                       | strip   |
| Messages (Vim errors, Refused Edit, clipboard notices) | strip      | strip                       | strip   |

Strip is the strip described above in every state. Where Compact and Minimal widen into
the strip it is the same element in the same place, and the badge is hidden while it
shows. The badge is a small label in the strip's colours inside the Field, a few px in
from its bottom-right corner (on a Single-line Field at its right end, centred top to
bottom); a Field taller than the viewport keeps it at the viewport's bottom edge while the
Field is on screen. It catches no mouse, and fades to about 12% opacity while the mouse is
over it or the Cursor (the caret, in Insert) is under it: the mouse's place is read by a
window capture `mousemove` listener, since a badge that catches no mouse has no `:hover`
(docs/engine-seams.md, "The badge and the mouse"). The Cursor's box is a contenteditable
Field's `cursorBox`, a Monaco Field's input at its caret, and on a textarea or input a copy
of its whole text, the Cursor's character in a span of its own, laid out in VimText's shadow
root with the control's layout CSS and content width (`textCaretBox`). Nothing of the Status
Line shows means nothing is painted, while the host (the mirror, the drawn Cursor) stays.

**Frames.** The content script runs in every frame; each frame owns its Fields, Sessions
and Status Lines, and a Field is Activated only by keys and focus inside its own frame.
A frame belongs to the Site of the page around it (GLOSSARY.md **Site**): it resolves the
top origin from `location.ancestorOrigins` (last entry; also works for nested and
sandboxed frames) and falls back to its own origin on a browser without that property (Firefox).

**Cursor.** Visual = native selection on every Field; a selection toolbar the page opens
over it is the page behaving as for a mouse selection. Visual block edits apply correctly
but only the primary range is highlighted. The Normal-mode Cursor depends on the Field:

- _Textarea and input_: a native selection of the char under the Cursor (a selection inside
  a text control is no document Range, so no page toolbar reacts to it).
- _contenteditable_ (ADR 0009, #71): the native selection is a caret collapsed before the
  Cursor's char, and VimText draws the Cursor in the Field's Status Line host: a steady block
  over the char's rect, a `backdrop-filter: invert(1)` in the host so it inverts the char
  and the page beneath, ignoring the mouse (#76: `mix-blend-mode: difference` inverts nothing
  where the page paints no background of its own, nor on Notion, which gives every element
  `isolation: isolate`, the host too; docs/engine-seams.md, "Inverting the drawn Cursor"). Normal and operator-pending draw the block, Replace a
  bar along the char's bottom; Insert, Visual and Command-line draw nothing, nor does a Field
  without focus. An Atom gets a block over its whole box; an empty line a one-char-wide block
  (the width of `0` in the Field's font) at the line's start; a char split by a soft wrap its
  last non-empty rect; a tab its whole rect. The block is re-measured after every render, on
  scroll (capture phase) and resize, on a ResizeObserver over the Field, and on mutations in
  the Field (one measurement per animation frame), and clipped to the Field's visible part.
  While it shows, the page's caret is hidden by a constructed stylesheet adopted by the
  Field's document or shadow root (`:focus, :focus * { caret-color: transparent !important }`),
  never by an attribute on the page's element. The stylesheet is lifted while a VimText write
  runs: Chromium's block merge carries it into the markup it writes, as a `<span>` around
  the moved text (#76; docs/engine-seams.md, "The caret-hiding stylesheet under editing"). A
  collapsible space at a soft wrap has no rect with a width; its block goes at the end of the
  line it ends, one `0` wide ("Measuring the drawn Cursor").

**contenteditable Fields** (M4, ADR 0007, decided in the grill of 2026-11-10).

- _Which element_: the editing host, the outermost element whose `isContentEditable` is true
  and whose parent's is not (`contenteditable="true"` and `"plaintext-only"`). Non-editable
  islands inside it are part of the Field. An element inside the host that is itself marked
  editable is its own Field, the innermost one around the caret winning (#69): Notion puts
  every block, marked `contenteditable`, inside one editable page root that keeps focus, so a
  key on the root resolves by the caret, and such a Field has focus while the root does and
  the caret is in it. So Notion has one Field, Session and undo history per block.
- _Single-line_: only when the host declares `aria-multiline="false"`; it then takes every
  Single-line Field rule (newline strip, rule 6, rule 7). On a page that does not handle
  Enter, rule 6 leaves the host as it was: outside Insert mode VimText cancels the browser's
  trusted line-break `beforeinput`, which would split the line at the caret (and replaced the
  Cursor's character while that was a one-character selection; #51);
  Insert-mode Enter stays native and the newline strip rejoins the lines. No guessing from height or role. Adding or removing the
  attribute ends a Session on that host; the next Activation makes the Field of the new kind.
- _Projection_: the Field's text is the host's plain text, read by VimText's own DOM walker
  so every offset maps back to a (node, offset) position. Line breaks follow `innerText`,
  which is the oracle where a case is ambiguous: a block-level computed `display` boundary,
  a `<br>` (not the trailing placeholder `<br>` of an empty block), a `\n` in
  `white-space: pre*` text; table cells in a row are joined by a tab; collapsed whitespace
  projects as rendered. Formatting is not in the projection. Three departures from `innerText`,
  where it is not what renders: each block is one line (`innerText` puts a blank line on each
  side of a `<p>`), a break that ends its block (`<div>a<br></div>`,
  a trailing `\n` in `pre`) makes no line of its own, and a `<br>` in front of a nested block is
  an empty line when alone on its line and no line after text (`innerText` reads one more for
  each) (docs/engine-seams.md "innerText as the oracle").
  A zero-width no-break space (U+FEFF, Slate's placeholder in an empty leaf) is nothing
  (docs/engine-seams.md "Zero-width no-break space").
- _Atoms_: a mention chip, an inline image, a `contenteditable="false"` island projects as
  one `U+FFFC`. Motions count it as one non-blank char; `x`/`dw` delete it whole. A yank
  stores the Atom's visible text (`@alice`, an image's `alt`, otherwise nothing), never `U+FFFC`.
  Any element inside the host whose `isContentEditable` is false is an Atom, and so is every
  replaced element or form control (`img`, `video`, `canvas`, `iframe`, `svg`, `input`,
  `button`, `select`, `textarea`, …; the list is `src/field/atoms.ts`): none is text the
  editor writes through. The one exception (#60, owner decision of 2026-11-12): a
  non-editable element with no text and no replaced element of its own draws only
  decoration, as Quill's list marker (an empty `ql-ui` span whose `::before` is the bullet)
  does. It is not an Atom and projects as nothing, so a list item's line starts at its text
  and `0x`, `I`, `dd` and `J` act on it as on a plain line.
- _Writes_ (non-Insert Modes): never a DOM mutation. The bridge selects the DOM range of
  the diff and, per step, offers the editor a cancelable synthetic `beforeinput`
  (`insertText`, `deleteContentBackward`, `insertParagraph`, with the range as its target);
  only if no listener cancels it does it run `document.execCommand('insertText' | 'delete')`
  (ADR 0008). An inserted `\n` is `insertParagraph` (what Enter does in the editor), a deleted
  one merges blocks through the delete. The write is asynchronous: each span is selected once
  the editor has settled from the host's last change (20 ms, set by the Slate fixture) and again
  if the editor puts its own selection back; its steps are spaced so the
  editor catches up, a render due meanwhile is merged into the next write, and the refusal and
  Controlled Field rules below read the Field once the write has settled. A write reaches the
  editor's model on the editors a pinned fixture covers (Lexical, Slate, Quill, ProseMirror);
  elsewhere the projection is the only signal, so a Diverged Edit there goes unseen. The
  editor's own handling is a Controlled Field rewrite (ADR 0004). A Refused Edit (the editor
  cancels the event and does nothing, `execCommand` returns false, or the DOM is unchanged) is
  dropped: the Field wins, the mirror resyncs, and the Status Line says the page refused the
  edit. Both cases show as the
  projection unchanged after the write, and that alone decides it: `execCommand` returns true
  for an edit the editor's `input` handler then puts back, so its return value is not read.
  The same test holds on every Field kind: a textarea or input whose page puts its whole value
  back after a write gets the message, and the change leaves the undo history, where a page that
  writes anything else is a Controlled Field rewrite. A `U+FFFC` an undo writes back for an Atom
  VimText no longer holds the element of is written as nothing, which is not a refusal; nor is
  one whose restore the editor took over and left undone (#62, accepted limitations below).
  The formatting at a write's edge is the editor's: text written at the end of a mark run takes
  the mark, as typing there would (`J` after an italic word makes the joining space italic).
  The Insert caret VimText sets on a boundary between two runs of text takes a side (#63):
  after a change that deleted text (`c`, `s`, `cw`, `C`, `S`), the side that held the deleted
  text; with nothing deleted (`i`, `a`, `I`, `A`, `o`, `O`), the side before it, as native
  typing there would. Keys typed while that caret settles are written on the same side. An
  editor that types into the leaf of the selection (Slate) follows it; one that leaves typing
  to Chromium takes the style before the boundary wherever the caret is (accepted limitations).
- _Insert_: the editor owns typing as on every Field; the mirror re-projects the whole host
  on every `input`. No size budget until a measured finding asks for one. The one exception
  is a key typed while a write is still settling (the `o` or `cw` that entered Insert has
  not landed, so the caret is not yet where the text goes): a character, Backspace and a
  multi-line host's Enter are taken from the page and typed into the mirror, and land with
  the merged write (#52); an unmodified arrow key moves the mirror's cursor, a character
  left or right or the same column a line up or down, so the typing after it lands there
  (#142); any other key stays the page's.
- _Keys during a write_ (#52): a page that refuses a write also refuses what keys pressed
  while it settled made on top of it (the Status Line says so); a page that rewrites it
  keeps both, its rewrite mapped under the keys' change and joined to that change's undo
  step. A write that changes text in several places (a merged one: two `dd` far apart)
  writes each changed run of lines as a span of its own, first to last, so the lines
  between them, an Atom's among them, are never rewritten.
- _Key Policy_: a multi-line contenteditable follows the textarea rows: `Enter` in Normal is
  the Vim motion; a chat composer submits with Insert-mode `Enter` or Cmd/Ctrl+Enter.
- _Registers_: plain text only. Cmd+V stays a Pass-through, so the editor's rich paste works.

**Registers & clipboard.** `"+` is the system clipboard (`clipboardRead`/`clipboardWrite`;
the engine writes when a yank, delete or change stores text into the register and reads at
paste time). `"*` is an alias of `"+`: the engine
knows no `*` register, so the bridge rewrites the register name before the engine sees the
key, where its other key decisions live. Before a `"+p`/`"*p` the bridge reads the clipboard
itself: a denied read drops the pending register and shows a Status Line message; the
engine's own read then only ever succeeds. The unnamed register never touches the clipboard.
Cmd+V in Normal is a Pass-through.

**Ex extras.** `:w` → notification no-op, never submits. `:q`/`:q!` → blur the Field.
`:wq`/`:x` → `:w` then `:q`; the Status Line stays until the `:w` notice closes. VimText never discards Field text.

**Session State** (`chrome.storage.session`, shared by all tabs/frames): registers (the
macros and search queries they carry included), search + command history, the last `f`/`t`
search. Per Field: marks, undo, the jump list. vimrc mappings are not stored here: every
Activation re-runs the vimrc from Settings. One key holds a plain-data snapshot of the
engine's global state (`src/engine/globalState.ts`). After every key pressed while a Session
exists, and when the command line closes (it commits its history inside its own input's
listener, after the key has passed the document), the frame snapshots that state and writes it when the
serialized form differs from the last one written or restored; a tab's own write coming back
as a storage change is skipped, every other change is restored into the engine before the next
key. Last writer wins: two tabs editing registers at the same moment end with whichever wrote
last, never a merge. A write the storage rejects (quota, or a read or write before the service
worker's grant) is logged and ignored; the tab keeps its in-memory state. The service worker
(`src/background.ts`) has one job, on install and on browser startup: grant content scripts
access to session storage (`setAccessLevel`). Nothing else runs there.

**Settings** (`chrome.storage.sync`):

- Site Policy keyed by the Site's origin (the top page's, ADR 0005): disabled /
  enabled+Insert / enabled+Normal. Unknown origin → enabled+Insert. No built-in deny list.
  One policy governs every Field on the page, in embedded frames too.
- Settings arrive asynchronously (storage read at load, then every change). The content
  entry treats the Site Policy as unknown until then: nothing is activated, and an
  Activation key reaches the page as usual but is remembered for the Field it was pressed
  on (forgotten when that Field loses focus). Every arrival, first load and later changes
  alike, runs one reconcile step on the focused Field when the document has focus: policy
  "off" disposes every Session; "normal" Activates it; "insert" Activates it only if the
  remembered key was pressed on it. This also catches an `autofocus` Field, which is
  focused before the content script runs, and a popup switch to "normal" while a Field is
  focused. A key pressed before the content script runs at all is lost.
  One blur does not forget the remembered key (#79): the one the page makes in answer to
  that very key, as Lexical does on Escape. Unless the policy is "off", the arrival then
  Activates that Field and focuses it again, while nothing else has focus.
- vimrc: a text box of ex commands (`map`, `noremap`, `set`, …) run through the engine on every
  Activation. The saved vimrc is the whole truth about user mappings: an Activation first clears
  every user mapping (engine mappings are global per frame), then binds each enabled Plugin's
  keys, then runs the vimrc, so a mapping deleted from the vimrc is gone at the next Activation
  in every tab, a vimrc save never disables a Plugin, and a vimrc mapping on a key a Plugin
  also binds wins (as a user's vimrc beats a plugin's default maps in Vim). On save (and on open) the
  options page runs the text through a scratch mirror line by line and lists each failing line
  with the engine's message under the text box; a clean vimrc lists nothing. The content script
  reports nothing for a bad line. Text typed into the box is kept until it is saved (#159): a
  change to another setting leaves it, and a vimrc saved elsewhere replaces only a box holding
  no edit; over an edit the page says one was saved instead.
- Status Line Style (Strip, Compact, Minimal; see "Status Line Style"): one value for every
  Site. Settings stored before it existed have no key and read Compact. A change applies to
  open Fields at once, in every tab, without a new Activation. The options page's
  Appearance section sets it with one card per style.
- Plugin toggles (surround, targets), off by default. A toggle takes effect at the next
  Activation in every tab, the rule the vimrc follows.
- Popup: global on/off, Site Policy for the current Site, Mode of the focused Field. Two
  queries to the content script: the Site origin from the top frame only (which also
  proves VimText runs there); the Mode from every frame, where only a frame holding a
  Session on its own active element answers, so a Field focused inside an iframe is
  reported. No answer → "No Field activated".

**Plugins** (`src/plugins/`, one module per Plugin; its oracle is the upstream plugin's own
documentation, GLOSSARY.md **Plugin**). A Plugin defines its operators, motions and actions
once at module load through the engine's `define*` API, and binds its keys through the
engine's `_mapCommand` (the public `mapCommand` cannot express an `operatorMotion` entry) on
every Activation, because those bindings land in the same keymap partition as the vimrc's
and the Activation's `mapclear` wipes them.

The engine's matcher takes a full match over a partial one and never waits (the `timeoutlen`
deviation under accepted limitations): `d`, `c`, `y` are complete operators and `in` is a
complete text object, so a `ds<character>` binding can never fire and `cin(` resolves as `c`
plus the object `n`. The bridge therefore has one Plugin key hook, where the `"*` rewrite
lives, that turns a typed sequence into a **Plugin Key**, a key name no keyboard produces.
With surround on it holds a `y`, `c` or `d` typed in plain Normal and feeds `<SurroundYs>`
(`<SurroundYss>` after a second `s`), `<SurroundCs>` or `<SurroundDs>` when `s` follows;
Visual `S` is rewritten to `<SurroundS>` at once. With targets on it holds `i`/`a` in
operator-pending and Visual and feeds the next/last Plugin Key when `n`/`l` follows. Esc
discards the held keys, is fed to the engine and counts as pending input, so it never reaches
the page as a bare Esc; any other key releases the held keys into the engine in order and
then takes the normal path. Held keys do not show on the Status Line. The hook knows only
grammar; every semantic (the motion and count after `<SurroundYs>`, text objects, `.`,
macros) is the engine's, running the Plugin's commands. A Plugin key is Key Policy row 1.

The second literal of `ys{motion}{char}` and `cs{old}{new}` is a one-shot catch-all
`<character>` binding the Plugin arms from inside the engine: it survives Pass-through keys
like a pending operator and is cancelled by Esc or any non-printable key the engine
receives. The Field losing focus cancels it too and discards the hook's held keys, so a
wait armed in one Field never takes a key typed in another. `.` repeats `ys`, `cs` and `ds` with the same characters (the Plugin keeps the last
ones and tells a `.` replay from a macro replay by the engine's input state being the
recorded one). Macros record Plugin Keys and replay through the engine unaided.

_surround, v1_: `ys{motion}{char}`, `yss{char}`, `cs{old}{new}`, `ds{old}`, Visual `S{char}`
(charwise and linewise); the four bracket pairs (the opening character adds inner spaces,
the closing one does not) with the aliases `b` `r` `B` `a`, and the three quotes; any other
character wraps literally. _targets, v1_: Seek for the pair and quote objects (`ci(` from
outside the parentheses finds the next pair; `i"` works from anywhere on the line), the
`n`/`l` prefixes (`cin(`, `dil"`, `vin(`), and the argument objects `ia`/`aa`. While a
Plugin is on, the Baseline keys it claims (`i(`, `i"`, Visual `S`) behave as the plugin
makes them behave in Vim.

**Manifest.** MV3. Permissions: `storage`, `clipboardRead`, `clipboardWrite`. Content script
on `http://*/*`, `https://*/*`, `all_frames: true`, `run_at: document_idle`, one classic IIFE
bundle (strict page CSPs block dynamic `import()`). No `activeTab`/`scripting`/`tabs`, no remote code.

## Tooling

TypeScript · esbuild (content, popup, options bundles) · Vitest browser mode (Chromium via
Playwright) for the sync layer · a second Vitest project in Node (`tests/node/*.test.ts`; one
file per repo-wide consistency check: `manifest.json` and `package.json` agree on the version;
the manifest's permissions, host match and `description` are reflected in `PRIVACY.md` and
`docs/store/listing.md`; `tools/package.mjs`, run as a child process against a throwaway
repository, refuses a version mismatch, a dirty tree and a wrong `--expect-tag` and zips `dist/`
with the manifest at the zip root) · Playwright e2e loading the unpacked extension against local
fixtures (textarea, single-line input, a React 19 controlled input bundled by esbuild into a
gitignored fixture file, a hand-written rewriting Controlled Field standing in for masks and
other frameworks, a page with same-origin, cross-origin and short frames) · GitHub Actions on
push/PR · `npm run package` (`tools/package.mjs`: the production build zipped with the manifest
at the zip root into the gitignored `release/vimtext-<version>.zip`, refusing a version
mismatch, a dirty tree or a tag that is not `v` plus the manifest version) · the `release`
workflow on `v*` tag pushes (gate, package script with the pushed tag, GitHub Release with the
tag message as notes and the zip attached; procedure in `docs/release.md`) · MIT · version
restarts at 0.1.0. Upstream engine tests are not re-run here. A second Playwright project,
`screenshots` (`npm run screenshots`; its own config, `playwright.screenshots.config.ts`, extends
the e2e config, so a bare `playwright test` runs `e2e` alone), drives the same launcher at
1280×800 against a comment-form fixture and rewrites the store screenshots under `docs/store/`,
and renders the store icon and promo tiles from their sources there (`store-art.spec.ts`);
it is outside the gate, so PNG churn never fails `npm run check`. The key sweep
(`tests/e2e/sweep.spec.ts`) runs each row of a case table (`tests/sweep/cases.ts`: keys, a
start text and cursor) on every Field kind and compares the text, cursor and Mode with Neovim's
(`tests/sweep/oracle.json`, which `npm run sweep:oracle` writes from `nvim -u NONE`, so neither
the gate nor CI needs Neovim), or with the row's known difference (`tests/sweep/exceptions.ts`,
each with its issue or reason). The gate runs the rows marked smoke; `npm run sweep` runs all of
them beside the engine alone on a plain CodeMirror page (`tests/fixtures/codemirror.ts`), and
`npm run sweep:table` prints each difference with whose it is.

## Accepted limitations

- No `hlsearch` highlighting in textarea/input (`n`/`N` work).
- Scroll commands (`Ctrl-d/u/f/b`, `zz/zt/zb`) approximate via visible line count and `scrollTop`.
- On a textarea or input Field the Replace-mode Cursor is indistinguishable from Normal
  except via the Status Line (a contenteditable Field draws a bar).
- Display-line motions are approximate on exotic fonts/CSS.
- On a Monaco Field, `.` after an Insert repeats the text that Insert left, as text (#120,
  ADR 0010): what Monaco added while it was typed (a closed bracket, an indent, an accepted
  suggestion) is in it as the characters they were, and Monaco adds nothing at the new place.
  `a(x<Esc>` leaves `(x)`, and `.` elsewhere puts `(x)` with the Cursor on the `x`; a line
  typed with Monaco's indent is repeated with those same spaces, whatever the indent there
  would be. The engine sees an Insert on a Monaco Field as one change, read at Esc from a
  diff of the texts and the caret, not key by key: an Insert that wrote in two places (a
  click between them) repeats as everything from the first to the last, the text between
  included.
  Pinned by tests/e2e/monaco-insert.spec.ts, ". after an Insert that Monaco added to".
- On every Field, not only a Monaco Field, a change made in Insert is placed among the same
  characters by the caret: taken to end where the caret is (`diffTextAtCaret`), else where a
  diff of the texts puts it last. A line put in by one input (a paste) above a line of the same
  indent is then repeated by `.` as it was put in; a page that put text among the same
  characters away from the caret is recorded at the wrong one of them, and `.` repeats its
  characters rotated (docs/engine-seams.md, "Insert-mode recording").
- On a Monaco Field, a bracket typed in Insert is closed or not as Monaco decides, with
  VimText as without it: not before a word character, and not for a moment after an Enter
  or after the page replaced the text (docs/engine-seams.md, "Monaco: bracket closing").
- On a Monaco Field a Vim command acts on Monaco's primary cursor and leaves that one: the
  extra cursors a person made (Alt+click, Cmd+D) are gone after the next command or motion
  (#118, ADR 0010). Pinned by tests/e2e/monaco-cursor.spec.ts, "a Vim command acts on the
  primary cursor and leaves one".
- On a Monaco Field no Vim key calls a feature of Monaco (ADR 0010, #113): go to definition,
  folding, commenting and placing the view have no key of VimText's (`gd`, `zc`/`zo`, `gc`,
  `zz`/`zt`/`zb` in a code editor's own Vim mode). Each does what the engine does with it on
  any Field, or nothing. The view follows the Cursor on every move.
- A site's own Vim mode (LeetCode, CodeBite and NeetCode each have one in their editor
  settings) is not detected: with it and the Monaco Field's setting both on, both act on
  every key. Turn one of the two off; the options page says so beside the setting. The
  setting is on by default (ADR 0011), so on such a site it is the person's to turn one off.
- Visual block highlights only the primary range.
- Engine deviation: a user mapping whose prefix is itself a bound key (e.g. `nnoremap <Space>x dd`
  while `<Space>` is `l`) never fires; the engine takes the full match at once instead of waiting
  like Vim's `timeoutlen`. Map from an unbound prefix such as `\` instead. Upstream behaviour, not ours.
- Engine deviation: Esc (or `Ctrl-c`, `Ctrl-[`) in the `:` command line opened from Visual mode closes it
  and leaves the Field in Visual, where Vim returns to Normal. Press Esc once more.
  Upstream behaviour, not ours (#81).
- `:%s` ends with the engine's "Found N matches" notice rather than Vim's "N substitutions on M lines".
- Linewise paste on a Single-line Field concatenates (`yyp` on `ab` gives `abab`): the newline
  is stripped as the input itself would.
- A 2nd `Esc` in Normal on a `type="search"` Field clears it (Chrome's own behaviour, rule 5
  passes the key through). `u` restores the text.
- On a Controlled Field that reformats every edit, the cursor may jump to where the page put
  the caret. A page that rewrites asynchronously leaves its rewrite as a separate undo step,
  so `u` can appear to do nothing there. On a page that filters every write (an uppercase
  filter), the first `u` restores the pre-edit text in the page's form; the page's rewrite of
  that restored text is a new change, so redo is gone and every further `u` appears to do
  nothing (it undoes the rewrite, which the page applies again).
- Fields that reformat in a `setTimeout` or set `.value` with no event are only reconciled on
  the next keystroke; the block cursor is gone until then.
- No VimText in `about:blank` / `srcdoc` / `blob:` frames the page creates: the manifest
  does not opt into `match_origin_as_fallback`. Text inputs there are rare (the common
  case is contenteditable, M4).
- On browsers without `location.ancestorOrigins` (Firefox) a cross-origin frame falls back
  to its own origin as the Site, so the top page's policy does not reach it.
- The popup's Mode comes from any frame holding a Session on its active element, so a
  Field left focused in a background frame can be the one reported.
- Plugins (M3 part 2): a held key (`d` while the hook waits for `s`) is invisible on the Status
  Line until the sequence resolves (one key for `d`, two for `ys`, which may still become
  `yss`). Macros record Plugin Keys, so `:reg` and `"qp` show `<SurroundDs>(`
  where `ds(` was typed; they replay correctly. A vimrc `nnoremap` cannot expand into a Plugin
  key (the engine resolves `noremap` against its own defaults only); `nmap` can. With targets
  on, `cin` followed by a key that is not an object cancels the `c` and stays in Normal mode
  where Vim beeps, as the stock engine does for `cix` (a failed text object ends the operator;
  the hook has no special case). targets' Seek ranks candidates by the default
  `g:targets_seekRanges` with every line taken as on screen (the hidden mirror has no
  viewport), so a next object below always beats a last object above; the implicit Seek for
  a quote stays on the cursor's line (`in"`/`il"` cross lines), and a count on `i"` is the
  count of `n`/`l` only. `ib` is the parentheses pair (Vim's alias), not targets' any-block.
  A pair whose brackets end and start lines of their own is charwise (`ci{` leaves `{}`),
  where Vim's inner block is linewise; `aa` on a sole argument takes its trailing whitespace
  (`( x )` leaves `( )`).
  In Visual, an object typed again grows only when the selection is wider than one
  character (a one-character inner cannot be told from a fresh `v`). Linewise
  Visual `S)` on a Single-line Field yields `(text)` (the newline strip). Visual `S` is not
  `.`-repeatable (vim-surround does not promise it). While `ys{motion}` or `cs{old}` waits for its character, a
  digit `1`-`9` is a count for the key after it, not the character (`ysiw3)` wraps with `)`;
  `0` and every other printable key are taken as typed). After a cancelled wait (Esc), `.`
  repeats that `ys`/`cs` with the last character it completed with, where Vim repeats the
  edit before it. A letter or a space as the replacement wraps with nothing, and `<` or `t`
  (a tag prompt in Vim) does nothing; a linewise wrap is not re-indented (vim-surround's
  `g:surround_indent`). Not in v1: the tag and function targets (`ysiw<div>`, `cst`, `dst`;
  own follow-up issue), `yS` `ySS` `cS` `gS`, Insert-mode `Ctrl-s`; targets' separator
  objects, `I`/`A`, any-block `ib` and any-quote `iq`, tag seeking and `g:targets_*`
  configuration.
- In a cross-origin frame whose embedding page's permissions policy denies clipboard access,
  `"+p`/`"*p` show a Status Line message and leave the text untouched; `"+y` still fills the
  register but the clipboard does not change. On a plain `http://` page (not a secure context)
  there is no clipboard API at all: every `"+`/`"*` command beeps with a Status Line message.
- contenteditable (M4): yank and put carry plain text, never formatting (Cmd+V keeps the
  editor's rich paste). Display-line motions and scrolls approximate on mixed fonts and sizes:
  the mirror takes the host's base font. VimText's edits land in the editor's own undo history
  as user edits, so Cmd+Z in Insert can undo them (Quill merges edits within one second into one
  step; Lexical and Slate may take one per step of a write); the self-heal resyncs on the next key.
  Notion's blocks are one Field each, so `j`/`k` stop at a block's edge. A contenteditable
  in a closed shadow root is unreachable.
- contenteditable (#63): on an editor that leaves typing to Chromium (Quill, Gmail's compose
  body), text typed after `cw` on the first word of a mark run takes the style before the run:
  Chromium's insertion at a boundary between two text nodes takes the style before it wherever
  the caret is, so the Insert caret's side reaches only an editor that types into the leaf of
  the selection (Slate). The end of a run and the no-deletion cases agree with Chromium's rule.
  Pinned by tests/e2e/quill.spec.ts, "accepted limitation: cw on the first word of the bold run
  types plain, as Chromium types in the style before the run (#63)".
- contenteditable (M4): `u` restores the text, not always its markup or marks. An undone line
  merge can leave the text in another block element, a character put back at the start of a
  bold run is plain, and a `plaintext-only` host keeps the `<br>` a merge left. An Atom comes
  back from `u` only while VimText still holds its element (the last 200 removed in that Field);
  an older one, or one the page took out without an `input` event, comes back as nothing.
  The restore is offered to the editor first, as a `beforeinput` of `insertFromPaste` with the
  Atom's markup as `text/html`; an editor that cancels it gets no `insertHTML`, and the Atom
  comes back only if that editor brings it back itself. The U+200B that holds the Atom's place
  while `insertHTML` lands is typed and deleted by the browser's own commands, never offered as
  a `beforeinput`, so no editor takes it into its model. Lexical cancels it and does nothing, so
  on Lexical `u` after deleting a decorator restores the text around it, without the decorator
  (#62). Chosen over restoring the decorator: Lexical cannot take a decorator back through the
  DOM (the `insertHTML` restore turned its whole line into the decorator's text), and pasting
  it back needs Lexical's own clipboard JSON, which the isolated world never holds.
- contenteditable (M4): a formatting shortcut (Cmd+B, Cmd+I) pressed while a write is still
  being applied, typically right after a caret move such as `A` or `o` typed faster than about
  60 ms, applies to nothing, and the text typed with it comes out unformatted (#72). The
  characters typed during the write are held and land with it as plain text (rule 4's
  exception); the shortcut is not held, so it reaches the page when nothing typed is there yet.
  The text is kept. Under heavy load the write can land in pieces, and a shortcut pressed
  between two of them applies at the editor's caret as it then stands, so the format can land
  on the wrong text instead (seen on Quill: the whole line bold). Holding the shortcut too would
  widen rule 4 and need a per-site list of formatting keys, and beeping would cross rule 4 as
  well; both cost more than a race only typing that fast hits. Where the shortcut lands depends
  on timing, so no test pins the unformatted outcome: tests/e2e/quill.spec.ts, "accepted
  limitation: Cmd+B pressed back to back after G A Enter keeps the line's text; its formatting
  depends on timing", pins only that the text is kept (under the pre-push load it ends plain,
  `one <b>two</b> three` or all bold); "Cmd+B pressed once the write has landed bolds what is
  typed after it" pins the shortcut once the write is in.
- contenteditable on Slate (#158): a linewise delete from the text's first line that ends at a
  list item (`2dd` or `Vjd` on a paragraph and a heading above a list) leaves an empty block of
  the last deleted top-level line's kind, an empty heading, where Vim leaves no line. `u` then
  writes the deleted lines back into that empty block, so they come back in its kind and the
  first line also loses its marks (its bold run): the text is restored, the first line's kind
  and marks are not. Slate's default editor does this to any deletion of that range, and a
  person who selects those lines and presses Backspace gets the same; no text write removes
  the top-level blocks above a list item and keeps the item's kind (docs/engine-seams.md, "A
  range from a block's start to the next block's", and the shapes probed in #158's finding,
  https://github.com/Kyu-seok/VimText/issues/158#issuecomment-7415140459). Pinned by
  tests/e2e/slate.spec.ts, "accepted limitation: 2dd from the first line leaves an empty
  heading above the list (#158)", "accepted limitation: Vjd from the first line leaves an
  empty heading above the list (#158)", "accepted limitation: u after Vjd from the first line
  restores the text; the first line comes back a heading without its bold (#158)" and
  "accepted limitation: Backspace over the first two lines, VimText inert, leaves the same
  empty heading (#158)".

## Milestones

- **M1** textarea + full engine via mirror + Status Line/command line + Site Policy + popup toggle.
- **M2** Single-line Field semantics + Controlled Fields + iframes. Part 1 (Single-line and
  Controlled Fields, issues #7 #8 #9) lands on `main` first; 0.2.0 is tagged only once iframes
  and the settings race (#6) are in.
- **M3** in three parts, each landing on `main`: part 1 clipboard registers (`"*` is an alias
  of `"+`) and Session State across tabs (a minimal service worker grants content scripts
  session storage; last writer wins) plus vimrc error reporting in the options page and
  mappings that replace rather than accumulate; part 2 Plugins (surround with the Plugin key hook first, then targets; decided in the grill
  of 2026-11-08, ADR 0006); part 3 Web Store release, decided in the grill of 2026-11-09: a
  package script and a tag-driven GitHub Release (the store upload itself is manual), the
  privacy policy and the store listing texts in the repo, screenshots generated from a fixture,
  the README for a public install, and a dogfooding pass as the submission gate: writing a
  comment on GitHub, Hacker News, Stack Overflow and Reddit's Markdown editor (its rich-text
  composer is contenteditable, M4) in Normal, Insert and Visual with `u` and `"+p`. A finding
  blocks the release only if it corrupts text, traps the page (a key the site needs never
  arrives, the form cannot be submitted or left) or throws; anything else is filed. 0.3.0 is
  tagged at the store upload; a resubmission after a rejection is a new patch version, never
  a re-cut tag. Announcements (Show HN, r/vim, r/chrome_extensions, Stack Overflow answers with
  affiliation disclosed, a GitHub Discussion) go out after approval, not at upload. Not in
  this part: Firefox/AMO, a CHANGELOG file (GitHub Release notes are the changelog), #12, #23.
- **M4** contenteditable Field, decided in the grill of 2026-11-10 (ADR 0007), in two parts,
  each landing on `main`. Part 1: the projection and the write path, the Atom, line, Single-line
  and refusal rules, the Status Line pinned for a Field taller than the viewport, with a bare
  contenteditable, a `plaintext-only` one, a shadow-rooted one and a pinned ProseMirror build as
  fixtures. Part 2: the `beforeinput`-first asynchronous write (ADR 0008) with pinned Lexical, Quill and Slate fixtures that check the editor's model, then a dogfooding pass in the
  docs/release.md style on Stack Overflow's answer editor, Reddit's rich-text composer, Gmail
  compose, Slack's message box, a GitHub comment and a Notion page, under M3 part 3's blocking
  rule (corrupts text, traps the page, throws; anything else is filed); the store listing,
  README and announcement limitation lines are rewritten in it. 0.4.0 is tagged after part 2.

Each milestone is a usable release.
