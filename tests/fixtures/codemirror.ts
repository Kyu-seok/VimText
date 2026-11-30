// E2E fixture: the Vim engine alone, `@replit/codemirror-vim` on a plain
// CodeMirror 6 editor with the extensions VimText's mirror has
// (src/engine/mirror.ts), and no VimText: the key sweep's reference for what the
// engine itself does with a row (tests/e2e/sweep.spec.ts). Bundled by
// tools/build.mjs into tests/fixtures/codemirror.js (gitignored) and loaded by
// codemirror.html, which the sweep opens from another origin with VimText's
// Site Policy off.
//   window.sweepEditor(text, offset)  makes the editor, the cursor at `offset`, focused
//   window.sweepRead()                its text and cursor offset
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history } from "@codemirror/commands";
import { vim } from "@replit/codemirror-vim";

let view: EditorView | null = null;

Object.assign(window, {
  sweepEditor(text: string, offset: number) {
    view?.destroy();
    view = new EditorView({
      state: EditorState.create({
        doc: text,
        selection: { anchor: offset },
        extensions: [vim(), history(), EditorView.lineWrapping, EditorState.allowMultipleSelections.of(true)],
      }),
      parent: document.getElementById("editor")!,
    });
    view.focus();
  },
  sweepRead() {
    return { text: view!.state.doc.toString(), head: view!.state.selection.main.head };
  },
});
