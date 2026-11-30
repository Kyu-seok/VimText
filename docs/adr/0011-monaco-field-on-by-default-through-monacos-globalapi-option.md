---
status: accepted
---

# The Monaco Field is on by default, and reaches a page's own Monaco through Monaco's `globalAPI` option

Decided by the owner on 2026-11-30 (#126). Supersedes two parts of ADR 0010 and keeps the rest: "The feature ships off, behind one setting" and "where `window.monaco` is absent, Monaco's input is not a Field". The Monaco Field is on for every install, LeetCode, CodeBite and NeetCode alike, and the setting stays so a person can turn it off.

Why: the Monaco Field held on LeetCode and CodeBite through the spike, the tickets of spec #115 and the live check of #122, so the setting no longer guards an experiment. NeetCode was the one site examined where VimText stood down: it bundles Monaco and never puts it on `window`.

## Decision

- **On by default, for new and existing installs.** The setting is stored under a key of its own, `monacoField`, default on. The `monaco` key an install stored while the Field shipped off is no longer read, so an install that stored it off reads on after the update. A switch-off stores `monacoField: false`, which every later read honours. Nothing is migrated: no write on update, no flag of a step done, and a second read gives what the first did.
- **NeetCode through Monaco's own option.** Monaco's ESM build puts its API on `globalThis.monaco` itself when `MonacoEnvironment.globalAPI` is true as its API module evaluates (monaco-editor 0.55.1, `esm/vs/editor/editor.api2.js` and `esm/vs/editor/internal/initialize.js`; `Environment.globalAPI` in its typings: "true by default in AMD and false by default in ESM"). VimText's page-world script defines `window.MonacoEnvironment` before the page's code runs, as an accessor. It reads `{ globalAPI: true }` until the page sets one, which covers a bundle that imports Monaco before the code that sets the environment runs. An object the page sets gets `globalAPI: true` added when it has no `globalAPI` of its own, the page's own keys kept; a page that sets `globalAPI: false` keeps it, and its Monaco stays its own. A `var MonacoEnvironment` of a classic script assigns through the accessor. The property is configurable: a page that defines it with `Object.defineProperty` replaces VimText's, and the route does not apply there. A `let` or `const` of that name at a script's top level is a binding of the script's own, which Monaco does not read, so it changes nothing.
- **A site's own Vim mode is documented, not detected.** With it and the Monaco Field both on, both act on each key. The setting's text, the README and docs/release.md say to turn off the site's own Vim setting, or this one. Detecting it would key on each site's markup or storage, which a site's rebuild changes, the reason ADR 0010 gave against searching a bundle.

## Considered options

- **Search the page's bundle for Monaco** (the webpack chunk global, module factories by a method name): ADR 0010 rejected it because the names change with each build of the site. `globalAPI` is Monaco's public option, so a rebuild of the site keeps it.
- **On by default for new installs only**: an install that stored the setting off did so while the feature was experimental and off unless switched on; most never chose. The owner chose both.
- **A one-time migration** (rewrite `monaco: false` to on and record that it ran): a write on update and a flag to keep in step. A new key gives the same result with no write.
- **Stay stood down on NeetCode**: its own Vim mode is in its editor settings. What that lacks is the one Vim across Sites that ADR 0010 is for.

## Consequences

- The page-world script changes one global on every page, setting on or off, because it runs at `document_start` in the page's world, where the settings cannot be read: `window.MonacoEnvironment`, which reads `{ globalAPI: true }` until the page sets its own. Monaco is the one reader of that name. On a page that bundles Monaco, Monaco then puts its API on `window.monaco`, as LeetCode's AMD build and CodeBite already do; on other pages nothing reads it, and a page script that tests for the name sees it there. Otherwise the script stays inert until a request: one listener, and nothing read, `window.monaco` included.
- Monaco treats `{ globalAPI: true }` as it treats no environment: it looks for `getWorker` and `getWorkerUrl`, finds neither, and falls back as it would. A page that writes `MonacoEnvironment = MonacoEnvironment || { getWorker }` would keep VimText's object and lose its `getWorker`, and Monaco would run its language work without that worker. None of the three sites does.
- A switch-off is per profile, as every setting in `chrome.storage.sync` is.
- Tests: `tests/e2e/options.spec.ts` and `tests/e2e/monaco.spec.ts` ("the setting's default") for the default and the switch-off; `tests/e2e/monaco.spec.ts`, "a page that keeps Monaco to itself", on the fixture built from the real package, which sets its `MonacoEnvironment` before Monaco evaluates and no `window.monaco`; `tests/e2e/monaco-page-world.spec.ts`, "the page's MonacoEnvironment", for what a page reads of the global on a page with no Monaco.
