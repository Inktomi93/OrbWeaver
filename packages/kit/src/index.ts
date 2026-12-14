// @orb/kit — intentionally empty. Every module is an explicit subpath export (package.json's per-module
// `"./<name>"` entries, `"#*"` for in-package imports) — that IS the convention, not a placeholder pending
// a barrel.
export { commonWrapper } from "./archive-paths/index.ts";
