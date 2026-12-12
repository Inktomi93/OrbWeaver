---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 2,1,0,0,1
area: tests
plan: typed-enforcers
---

# PaintedArt cannot be cast into being

## What

Make `orb/no-unsafe-cast` refuse a cast to a brand shape outside its minter, whatever the operand. Today `isPhantomBrand` in `tooling/src/eslint/unsafe-cast.ts` recognises only an intersection with a `declare const` unique-symbol mark, so a witness interface keyed by a module `Symbol()` (`PaintedArt` in `tests/support/browser/over-art-contrast.ts`, keyed by `PAINTED`) is not a brand to the rule, and `{} as PaintedArt` compiles and lints clean. Widen the judge's `isBrand` to a brand shape: an object type with a required member keyed by a unique symbol this program declares, whether an ambient `declare const` mark or a module `const` symbol. Feeding the widened `isBrand` into the existing judge covers every spelling the rule already routes through it: `as`, `castId`, a type or assertion predicate, an overload that promises the shape and a zod `custom` named by it. The refusal must not depend on the operand: a spelled `{}`, `Object.freeze({})`, a literal with the key missing and an opaque value are each refused unless the operand is already assignable to the shape. Re-check the six existing `Object.freeze({})` entries in `UNSAFE_CAST_HOMES` (the credential execution witness, the every-owner run and estimate, and the role states) stay expression-scoped homes with their reasons. Add a plant row to `tests/tooling/eslint-no-unsafe-cast.test.ts` for each spelling, then mount the rule on `tests/support/browser` through the 2196 mount. The witness's own mint, the object literal returned by `paintedArt`, is not a cast and stays; `PAINTED` stays unexported so no other file can build the literal.

Codemod: none. The population is the rule change plus a few witness sites, so hand-edit them. If the widened rule's findings show more than a handful of the same empty-object cast to a witness, run them as a plan-driven codemod copied from `tooling/src/codemods/strict-object-sites` (the `.claude/skills/codemod/SKILL.md` mass-migration steps).

## Why

A witness that any file can forge by casting an empty object proves nothing about painted art. The compiler cannot refuse the cast, because an empty object cast compiles for every brand shape, so the lint rule is the only check.

## Done when

A cast of `{}`, `Object.freeze({})`, a key-less literal and an opaque value to `PaintedArt`, and to a witness interface declared with an ambient mark, each fails lint outside its minter, with one plant row per spelling in `tests/tooling/eslint-no-unsafe-cast.test.ts` (and a row that the cast passes inside an `UNSAFE_CAST_HOMES` entry). The existing server witnesses keep their entries and no new finding appears in `packages/*/src`. Sequence after the 2196 mount so the test-support file is covered.

## Evidence

Filled at landing: what ran and where its output is.
