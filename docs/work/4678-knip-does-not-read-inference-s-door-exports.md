---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: B
scores: 2,1,2,2,1
area: inference
plan: model-facts
---

# Knip does not read inference's door exports, so an unused public export there passes both gates

## What

`knip.ts:107-109` sets `includeEntryExports: true` for kit, contracts and db; `knip.ts:110` omits it for inference, and the block's two comments explain only the settings it does carry. Without it knip skips an entry file's exports and any non-entry export re-exported through one, and `packages/inference/package.json` publishes exactly one door, `"."` to `src/index.ts`. So every unused public export of `@orb/inference` passes `pnpm knip` and `pnpm knip:prod`, while the identical export in `@orb/contracts` fails.

## Why

The gate exists to catch a public surface nothing uses, and the package with the largest surface is the one it does not read. ADR 0318 states the intent plainly — knip reads the declared exports as the public surface, so an export no production package uses is reported — and no comment or ruling records a reason for the omission.

## Done when

The inference block matches the other app packages; whatever the widened view reports is wired into a production path, kept with a recorded reason at the export, or deleted; `pnpm knip` and `pnpm knip:prod` both pass with the setting on; and no unused public export of the package remains.

## Evidence

Filled at landing: what ran and where its output is.
