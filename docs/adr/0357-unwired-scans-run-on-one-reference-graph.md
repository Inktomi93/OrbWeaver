---
kind: adr
status: active
updated: 2026-11-29
---

# The unwired scans run on one typed reference graph

## Context

Each unwired scan walked and resolved the tree on its own, with its own role reader and engine, one program per world. A prototype index over one merged program answered the same questions in one build, and its port now lives in tooling/src/unwired/engine/.

## Decision

tooling/src/unwired/engine/ is the one core of the unwired tool. It builds the typed reference graph fresh on every call over one merged in-memory program, and every unwired verb is a query over it. A world the merge cannot hold, listed in `WORLDS_APART`, is walked as its own program, and its reads credit the same declarations. The ports census (`pnpm unwired ports`) and the modules it is built from stay on the TypeScript 6 compiler. Those modules are the plan, targets, doors and forgotten-exports modules under tooling/src/unwired/ports/. The census plans rewrites for the port-ownership lint rules and shares their flow helpers in tooling/src/eslint/, which run on TypeScript 6. A scan moves onto the graph only after a row-by-row diff against its current output, with every moved row explained. When a scan has moved, its old engine path is deleted in the same change. The prototype under reports/api-play/ is reference material only and is deleted once every parity row is closed. Homes: tooling/src/unwired/engine/, the scans under tooling/src/unwired/scans/, the graph questions under tooling/src/unwired/questions/, the verbs in tooling/src/unwired/run.ts, plan docs/plans/unwired-code/design.md.

## Consequences

Fixes to the per-scan engines stop; their items wait on the move of their scan. The one exception is a heap fix to the scans that was reviewed before this ruling; it lands because those scans still run until they move; it adds no new path-text library test. One site-role reader and one resolver serve every verb. A read counts as use only in product code, a dev-bridge global read, a read by `tooling/src/snap/`, or a DOM read by a page script under `tooling/src/ui-audit/`, since snap and the ui-audit page scripts drive the real app. A script whose output ships, such as a package build or a published package's `prepare`, also runs in the product, and so does the tooling it calls. A private root manifest's scripts do not ship. Other tooling and test reads annotate a finding. A full build is the cost of every call; a dev-only dump and --from run may skip it.

## Alternatives rejected

Keep patching each scan engine: rejected, every fix lands twice and the engines disagree. Persist the graph and update it incrementally: rejected by the owner, a fresh build proves itself.
