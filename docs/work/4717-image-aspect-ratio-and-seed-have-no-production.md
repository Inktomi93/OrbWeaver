---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: B
scores: 2,1,1,1,2
area: inference
plan: model-facts
---

# Image aspect ratio and seed have no production writer, so the drop warning guards a path nothing reaches

## What

Only a test sets `aspectRatio` or `seed` on an image request; the server's imagery request type in `packages/server/src/domain/imagery/contract/service.ts` has neither field. The drop warning reuses `image_size_dropped` with no payload. Give the fields a production writer or hide them from the capability, and give the warning its own code and payload. Review: `reports/code-reviewer/2026-12-04-model-facts-wire.md` P2-4 and P3-2.

## Why

A capability that states ratio and seed with no caller able to ask for them is a promise with no reader.

## Done when

A production caller sends ratio and seed and a case shows them carried or warned by name with their values, or the leaves are removed with their readers.

## Evidence

Filled at landing: what ran and where its output is.
