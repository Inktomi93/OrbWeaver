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

Only a test sets `aspectRatio` or `seed` on an image request; the server's imagery request type in `packages/server/src/domain/imagery/contract/service.ts` has neither field. The drop warning reuses `image_size_dropped` with no payload. Owner ruling: wire both on the server side now (the imagery request and service carry them through to the inference image request); a client control is not part of this item. Give the drop warning its own code with the field and value as payload. Review: `reports/code-reviewer/2026-12-04-model-facts-wire.md` P2-4 and P3-2.

## Why

A capability that states ratio and seed with no caller able to ask for them is a promise with no reader.

## Done when

The imagery service accepts aspect ratio and seed and passes them to the inference image request; a case through the imagery door shows them in the captured body on a wire that carries them and as a named warning with field and value on a wire that drops them; fixed in both inference packages.

## Evidence

Filled at landing: what ran and where its output is.
