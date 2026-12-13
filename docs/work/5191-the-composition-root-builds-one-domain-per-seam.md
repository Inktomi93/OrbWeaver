---
kind: work
status: open
updated: 2026-12-13
priority: P2
challenge: B
scores: 2,1,2,1,2
area: server
plan: package-and-domain-layering
---

# The composition root builds one domain per seam, in tier order, with no late-binds

## What

Owner: "the comp root is one massive file now right?" (deja:61275a0a-0c69-4e70-a7df-96caa953232b). `packages/server/src/entry/compose/services.ts` holds the build order, the late-bind holders and most cross-domain wiring, and seam files bundle domains that need each other (`assets-character.ts`, `search-discovery.ts`, `automation-plugin.ts`). Once the tiers are enforced, give each domain its own seam in `packages/server/src/entry/compose/`, built in tier order, and reduce `services.ts` to calling the seams in that order and returning the `Services` bundle. Core-0 §3's server tree lists only `index.ts`, `app.ts` and `http/` under `entry/`, while the tree also holds `compose/`, `boot/`, `auth/`, `import/` and `contract/`: redraw §3 when this item reshapes `compose/`.

## Why

The bundled seams and the late-bind holders exist because the domains form loops; once the loops are gone, keeping them hides the order the tiers state.

## Done when

Each domain has one seam, `services.ts` holds no late-bind holder and no cross-domain op mapping, and the composed integration suites pass.

## Evidence

Filled at landing: what ran and where its output is.
