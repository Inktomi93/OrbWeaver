// The just-bash dependencies the product never installs. pnpm-workspace.yaml drops each one with a `just-bash>` override,
// and tests/workbench/one-engine.test.ts fails when that override list and this tuple differ.

/** `run` bundles a second QuickJS, sql.js runs SQLite in WASM, and the rest are a compiler and native codecs no
 *  command the workbench keeps loads. */
export const JUST_BASH_DROPPED = ["run", "sql.js", "typescript", "node-liblzma", "@mongodb-js/zstd"] as const;
