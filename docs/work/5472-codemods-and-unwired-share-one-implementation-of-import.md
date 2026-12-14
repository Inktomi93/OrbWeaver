---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,2,1,2
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# Codemods and unwired share one implementation of import spelling, doors, site keys and export lookup

## What

Move the pure duplicated logic into `tooling/src/floor/shared-facts/`: one specifier speller (the policy form of `planSpecifier` in `tooling/src/codemods/lib/specifier.ts`) that `unwired/ports/doors.ts`, `unwired/ports/plan.ts` and `move-module-files` call; one door and package-`exports` picker that `doors.ts` and `move-declarations/scripts/modules.ts` share; the site-key constants (`REFERENCE_KINDS`, `MODULE_SCOPE` and the joins) imported by `codemods/lib/site-key.ts` and `unwired/questions/site-plan.ts`, with a parity test over one fixture; `placementOf` in place of `doors.ts` `tierOf` and a `portsFileOf` helper in place of the local ports regexes in `moves.ts`; and one tree-sitter `exportsName` in the codemod lib used by `derive-port-members` and `move-declarations`.

## Why

The copies already disagree: `unwired/ports/plan.ts` spells a same-area import with a plain relative path where the policy speller names `#src/`, so `derive-port-members` writes an import `package-parent-climb` refuses; `move-module-files` spells a cross-module relative path the policy refuses; the two door pickers order conditional exports and choose doors differently; and `derive-port-members` checks an export by a regex that does not confirm its source.

## Done when

Each pair calls one shared function, a planted same-area two-climb target makes `derive-port-members` write the policy form, the site-key parity test passes on both walkers, and the codemod fixtures and unwired suites pass.

## Evidence

Filled at landing: what ran and where its output is.
