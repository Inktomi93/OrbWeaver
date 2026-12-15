---
kind: tooling
status: open
updated: 2026-12-15
priority: P2
challenge: C
scores: 1,0,1,1,1
area: tooling
plan: unwired-tool
---

# Package front doors re-export by name, and Biome refuses export star in them

## What

Replace every `export * from` in a package front door with named re-exports, by codemod under `tooling/src/codemods/` (the `codemod` skill): ask the checker what each source module exports and write `export { a, type B } from "./x"`. The doors that hold them include `packages/contracts/src/inference/index.ts`, `packages/db/src/schema/index.ts`, `packages/contracts/src/inference/capability/index.ts`, `packages/contracts/src/refinery/index.ts` and `packages/contracts/src/preset/index.ts`, plus single lines in the card-frame door of kit and the world-info, regex, persona, imagery, embeddings, chat and buddy doors of contracts; the codemod finds every one itself. Then drop `noReExportAll: "off"` from the `packages/*/src/**/index.ts` override in `tooling/src/biome-config/policy.config.ts`, keep `noBarrelFile` off there, and run `pnpm biome:write`.

## Why

An `export *` hop hides which symbols a door publishes: the compiler names none of them, the shapes scan cannot report a re-export chain whose outer hop is `export *`, and knip and the graph cannot tell a re-export nobody imports from one in use. Named re-exports let the compiler do that work.

## Done when

No `export * from` remains under `packages/*/src`; Biome's `noReExportAll` is an error in package front doors and `pnpm biome:check` passes; `pnpm typecheck` passes; the db schema door still serves Drizzle's `import * as schema` readers, shown by the db and server persistence suites passing; and `pnpm unwired all --lenses=shapes` reports the re-export chains the star hops hid.

## Evidence

Filled at landing: what ran and where its output is.
