// Every package file that loads a module with `import()`, and why. A lazy edge hides from every rule that reads static
// imports, so `.dependency-cruiser.ts` refuses a dynamic import from any package file this table does not name.

/** Each lazy loader's repository path and the reason its load waits. */
export const LAZY_LOADERS = {
  "packages/server/src/entry/index.ts": "the lifecycle graph parses the environment as it loads, so its import reports a refused key",
  "packages/server/src/entry/reset-owner-password.ts": "the process seams parse the environment as they load, so their import reports a refused key",
  "packages/inference/src/backends/local-light/model-worker.ts": "the model Worker loads its cache inside its message loop",
  "packages/inference/src/backends/local-light/model-cache.ts":
    "the transformers runtime loads only when a local model runs, or from the testkit's kernel seam",
  "packages/plugin-toolchain/src/cli.ts": "the compiler and the contract schemas load only for a project command, so `support` stays fast",
  "packages/ui/src/charts/chart/chart.tsx": "the chart renderer loads behind one lazy boundary for every chart consumer",
  "packages/ui/src/markdown/shiki-plugin.ts": "a highlighting grammar loads when a fence names its language",
  "packages/ui/src/markdown/frame/frame-document.ts": "the server renderer loads only for a frame document",
  "packages/client/src/entry.ts": "the app graph loads after the awaited polyfill install",
  "packages/client/src/main.tsx": "the dev tracer, the config sections and the dev handles load only in dev",
  "packages/client/src/routes/router.tsx": "the authed app loads behind the route's lazy component",
  "packages/client/src/lib/platform-polyfills.ts": "the Temporal polyfill loads only where the browser lacks it",
  "packages/client/src/lib/display-pass.worker.ts": "the display Worker installs the polyfills before its first job",
  "packages/client/src/features/credentials/lib/pasted-fields.ts": "the YAML parser loads on first use, never with the app's first load",
  "packages/client/src/features/preset/components/lazy-preset-editor.tsx": "the preset editor surface loads when it opens",
  "packages/client/src/features/regex/components/regex-editor-fields.tsx": "the code editor loads only for this editor",
  "packages/client/src/features/plugin/components/plugin-scripted-surface.tsx": "the plugin interpreter and its WASM load when a scripted surface mounts",
  "packages/client/src/features/config/components/theme-editor.tsx": "the theme CSS field and the code editor stay out of the entry chunk",
} as const satisfies Readonly<Record<string, string>>;
