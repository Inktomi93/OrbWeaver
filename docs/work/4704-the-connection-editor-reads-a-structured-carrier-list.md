---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,0,1,1,1
area: client
plan: model-facts
---

# The connection editor reads a structured-carrier list as no and saves a boolean the schema refuses

## What

The capability fact row for `generation.output.structured` in `packages/client/src/features/credentials/lib/connection-capability-fact-model.ts` still uses a boolean editor after the leaf became a list of structured shapes. Give it a list or choice editor over `STRUCTURED_SHAPES` with a total label `Record`. Review: `reports/code-reviewer/2026-12-04-model-facts-shapes.md` F1.

## Why

A route stating `["schema"]` shows structured output as no, and a yes override writes `true`, which `declaredCapabilitySchema` refuses, so `connection.update` fails to save.

## Done when

A case writes a structured-shape override through `connection.update` and reads it back; a schema-capable route reads its shapes in the row; the rendered row passes ux-reviewer.

## Evidence

Filled at landing: what ran and where its output is.
