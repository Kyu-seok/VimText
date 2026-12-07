import {
  loadSettings,
  setSitePolicy,
  updateSettings,
  isStatusLineStyle,
  watchSettings,
  type Settings,
  type SitePolicy,
} from "../src/settings/settings";
import { checkVimrc, type VimrcError } from "../src/engine/vimrc";

const vimrc = document.getElementById("vimrc") as HTMLTextAreaElement;
const saveVimrc = document.getElementById("save-vimrc") as HTMLButtonElement;
const vimrcStatus = document.getElementById("vimrc-status")!;
const vimrcErrors = document.getElementById("vimrc-errors") as HTMLUListElement;
const vimrcChanged = document.getElementById("vimrc-changed")!;
const surround = document.getElementById("plugin-surround") as HTMLInputElement;
const targets = document.getElementById("plugin-targets") as HTMLInputElement;
const monacoField = document.getElementById("monaco-field") as HTMLInputElement;
const styleRadios = [...document.querySelectorAll<HTMLInputElement>('input[name="status-line-style"]')];
const sitesBody = document.querySelector("#sites tbody") as HTMLTableSectionElement;
const settingsFieldset = document.getElementById("settings") as HTMLFieldSetElement;
const loadError = document.getElementById("load-error")!;

function renderSites(settings: Settings): void {
  sitesBody.textContent = "";
  const origins = Object.keys(settings.sites).sort();
  if (!origins.length) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="3" class="muted">No site-specific policies yet. Use the toolbar popup on a site to add one.</td>`;
    sitesBody.appendChild(tr);
    return;
  }
  for (const origin of origins) {
    const tr = document.createElement("tr");
    const name = document.createElement("td");
    name.textContent = origin;
    const sel = document.createElement("select");
    for (const [v, label] of [
      ["insert", "On, start in Insert"],
      ["normal", "On, start in Normal"],
      ["off", "Off"],
    ]) {
      const o = document.createElement("option");
      o.value = v!;
      o.textContent = label!;
      sel.appendChild(o);
    }
    sel.value = settings.sites[origin]!;
    sel.addEventListener(
      "change",
      () => void updateSettings((s) => setSitePolicy(s, origin, sel.value as SitePolicy)),
    );
    const remove = document.createElement("button");
    remove.textContent = "Remove";
    remove.addEventListener("click", () => void updateSettings((s) => setSitePolicy(s, origin, "insert")));
    const c2 = document.createElement("td");
    c2.appendChild(sel);
    const c3 = document.createElement("td");
    c3.appendChild(remove);
    tr.append(name, c2, c3);
    sitesBody.appendChild(tr);
  }
}

/** The failing lines of a vimrc under the text box; nothing when it is clean. */
function renderVimrcErrors(errors: VimrcError[]): void {
  vimrcErrors.textContent = "";
  for (const { line, text, error } of errors) {
    const li = document.createElement("li");
    li.textContent = `line ${line}: ${text} — ${error}`;
    vimrcErrors.appendChild(li);
  }
}

/**
 * The stored vimrc the box's text starts from: the one it last showed, or this page's last
 * save. The box holds an edit while its text differs from this one (#159).
 */
let vimrcBase = "";

/**
 * The texts this page's Save sent and has not seen stored yet, oldest first. A stored vimrc
 * that is one of them is this page's own save, whatever the person typed after the click,
 * until a render puts other text in the box: the box then holds nothing typed on from a click.
 */
const vimrcSaves: string[] = [];

/**
 * Shows the stored vimrc in the box unless the box holds an edit, which is the person's until
 * they save it; an edit a vimrc saved elsewhere would replace is kept, and the page says so.
 */
function renderVimrc(stored: string): void {
  const own = vimrcSaves.indexOf(stored);
  if (own >= 0) {
    // The box held this text at the click: what it holds now was typed on from it.
    vimrcSaves.splice(0, own + 1);
    vimrcBase = stored;
  } else if (vimrc.value === vimrcBase || vimrc.value === stored) {
    if (vimrc.value !== stored) vimrcSaves.length = 0;
    vimrc.value = stored;
    vimrcBase = stored;
  }
  vimrcChanged.hidden = stored === vimrcBase;
}

function render(settings: Settings): void {
  renderVimrc(settings.vimrc);
  renderVimrcErrors(checkVimrc(settings.vimrc));
  surround.checked = settings.plugins.surround;
  targets.checked = settings.plugins.targets;
  monacoField.checked = settings.monacoField;
  for (const radio of styleRadios) radio.checked = radio.value === settings.statusLineStyle;
  renderSites(settings);
  // Rendered cleanly, the settings were read: an error a failed render showed is stale.
  loadError.hidden = true;
}

// Each change takes the control's value as the person leaves it: its update may wait for an
// earlier one, whose stored settings `render` puts back in the controls first (#152).
saveVimrc.addEventListener("click", () => {
  const text = vimrc.value;
  // Not the box's base until stored: the render of an earlier queued update would then count
  // the box as holding no edit and put that update's older vimrc in it (#152).
  vimrcSaves.push(text);
  void updateSettings((s) => {
    s.vimrc = text;
  }).then(
    () => {
      // Still unseen when the write's storage change comes after this, or never comes because
      // the text was stored already.
      if (vimrcSaves.includes(text)) renderVimrc(text);
      // The errors render from the storage change the save triggers (`watchSettings`).
      vimrcStatus.textContent = "Saved. Applies on the next Field activation.";
      setTimeout(() => (vimrcStatus.textContent = ""), 3000);
    },
    (e: unknown) => {
      // Never stored: the same text stored later is another context's save.
      const i = vimrcSaves.indexOf(text);
      if (i >= 0) vimrcSaves.splice(i, 1);
      console.error(e);
    },
  );
});
surround.addEventListener("change", () => {
  const on = surround.checked;
  void updateSettings((s) => {
    s.plugins.surround = on;
  });
});
targets.addEventListener("change", () => {
  const on = targets.checked;
  void updateSettings((s) => {
    s.plugins.targets = on;
  });
});
for (const radio of styleRadios) {
  radio.addEventListener("change", () => {
    const style = radio.value;
    if (!radio.checked || !isStatusLineStyle(style)) return;
    void updateSettings((s) => {
      s.statusLineStyle = style;
    });
  });
}
monacoField.addEventListener("change", () => {
  const on = monacoField.checked;
  void updateSettings((s) => {
    s.monacoField = on;
  });
});

// Disabled in options.html until the first render, so what is entered before it is not
// overwritten (#150); enabled whatever that render does, so a failed one locks no one out.
void loadSettings()
  .then((settings) => {
    render(settings);
    // Shown the stored settings, the controls take input; tests wait for the mark (#150).
    document.documentElement.setAttribute("data-vimtext", "ready");
  })
  .catch((e: unknown) => {
    console.error(e);
    loadError.textContent = "The stored settings could not be shown. Saving a setting here replaces them.";
    loadError.hidden = false;
  })
  .finally(() => {
    settingsFieldset.disabled = false;
  });
watchSettings(render);
