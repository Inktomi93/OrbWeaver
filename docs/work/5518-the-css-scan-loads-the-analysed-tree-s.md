---
kind: bug
status: open
updated: 2026-12-15
priority: P1
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: unwired-tool
---

# The css scan loads the analysed tree's tailwindcss the way the tree's package resolves it

## What

The whole-tree `pnpm unwired all` run on 2ae09ca04e finished the build and dom scan, then failed at the next scan: `cssPass` in `tooling/src/unwired/scans/css/css.ts` threw a ZodError on `__unstable__loadDesignSystem` (deja:97933d8c-900f-4f62-977c-25fff656bf66). It resolves tailwindcss with `require.resolve`, which picks the package's CommonJS build `dist/lib.js` (tailwindcss 4.3.5), then loads that path with `import()`. Node cannot read that build's named exports, so the namespace holds the function only under `default`. The planted test package in `tailwindcss` of `tests/tooling/unwired/_planted.ts` is ESM-only, so `tests/tooling/unwired/graph-css.int.test.ts` stays green while the real tree fails. Load the module with the same `require` that resolved it, and make the planted package expose a CommonJS entry under the require condition like the real one.

## Why

The css scan and every scan after it never ran on the real tree, so a full run cannot finish.

## Done when

The planted tailwind package carries a require-condition CommonJS entry that re-exports the real `dist/lib.js`, and the css test goes red on the current loading and green after; a whole-tree `pnpm unwired all` passes the css scan.

## Evidence

Filled at landing: what ran and where its output is.
