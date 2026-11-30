// The Monaco fixture's `MonacoEnvironment`, set before Monaco's modules
// evaluate (tests/fixtures/monaco.ts imports this first), as a site's bundle
// does: NeetCode's holds `getWorker` alone. `?globalAPI=0` adds
// `globalAPI: false`, a page that keeps Monaco to itself and says so.
const environment: Record<string, unknown> = { getWorker: () => new Worker("monaco.worker.js") };
if (new URLSearchParams(location.search).get("globalAPI") === "0") environment["globalAPI"] = false;
Object.assign(self, { MonacoEnvironment: environment });
