---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: A
scores: 3,1,2,1,3
area: tooling
plan: model-facts
---

# The shared backend seams get doors and a module is entered only through its door in any spelling

## What

`package-subpath-crossing` judges only aliased imports, so a relative import into another module's internal file passes where the same edge spelled `#src/` is refused. The shared seams `backends/http/`, `backends/wire/` and `backends/v4/` have no `index.ts`, so a relative path is the only way in today. Ruling (delegated): each seam gets an `index.ts` door under ADR 0015, then the rule widens to relative imports and the sites move to doors by codemod, one batch per package. Source: `reports/lanes/2026-12-05-inference-gate-audit.md` item 3 and fork F2.

## Why

`docs/law/Core-0-Architecture-and-Structure.md` rules one door per module; today the rule reads the spelling, not the edge.

## Done when

The three seams have doors; the widened rule is on at zero across the packages; the plant shapes in the audit report fail `pnpm depcruise`.

## Evidence

Filled at landing: what ran and where its output is.
