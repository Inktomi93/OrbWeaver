---
kind: tooling
status: open
updated: 2026-12-15
priority: P2
challenge: B
scores: 3,1,1,1,2
area: tooling
plan: package-and-domain-layering
---

# The published plugin surface is one shared fact, and no tool flags what plugin authors may call as unused

## What

Owner: "we just really want the plugin we publish and reserve so that plugins abilities dont get marked as unused or flagged or dead because we leave stuff for plugin makers to use" (deja:97933d8c-900f-4f62-977c-25fff656bf66). Add a shared fact under `tooling/src/floor/shared-facts/` naming the published surface: the SDK declarations from `packages/plugin-sdk/package.json` `files`, `packages/contracts/src/plugin/`, the guest-callable tables `HOST_FUNCTION_CAPABILITY` and `UI_PROXYABLE_HOST_FUNCTIONS` (`packages/contracts/src/plugin/host-v1.ts`) with the handlers they map to, `packages/plugin-toolchain` and the showcase bundles. Every tool reads it instead of its own spelling:

- unwired: `tooling/src/unwired/engine/plugin-surface.ts` re-exports it; params, unions, dom, css, shapes, procedures, columns and codes credit it; `removed-keys.ts` drops `RECEIVER_PATHS.plugins`; `keptByRuling` credits a contract type the SDK spells under another name or inline, not only by same name.
- knip: a runtime export under `contracts/src/plugin` or the plugin host that only guests or the SDK reach is credited, read from the fact rather than tags.
- dependency-cruiser `no-orphans`, the codemods (`apply-export-dispositions`) and the other spellings listed in `reports/scout/2026-12-14-plugin-surface.md` read the same fact.
  A guest-callable handler is live because its guest call name maps to it, not only by import.

## Why

Plugin authors compile and call against this surface from outside the tree, so a tool that sees no in-tree reader calls it dead and a cleanup deletes an ability we publish on purpose.

## Done when

One shared fact names the surface and every listed reader imports it; a planted SDK member, contract export and guest-only host handler with no in-tree caller is reported by none of unwired's scans, `pnpm knip:prod`, dependency-cruiser or the export-disposition codemod; removing the fact entry makes each report it.

## Evidence

In part on main (b1fdace68a): `tooling/src/floor/shared-facts/plugin-surface.ts` names the surface, and params, unions, codes, knip, the orphan rule and the export-disposition codemod read it, with `tests/tooling/unwired/graph-plugin-surface.int.test.ts` planting it. Still open per that merge: planted proofs for knip and the orphan rule, for the dom, css, shapes, procedures and columns scans, and for removed-keys, and the remove-the-entry control. The same merge changed `tooling/src/codemods/apply-export-dispositions/scripts/dispositions.ts`, where 5520's type error sits.
