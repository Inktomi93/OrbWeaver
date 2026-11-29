---
kind: bug
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: imagery
lane: wt/agent-a99deab098b100b12
plan: unwired-code
---

# A picture request with no image connection refuses before paying for the prompt extraction

## What

`generatePicture` runs the paid prompt extraction before it checks that the host has an image connection (`packages/server/src/domain/imagery/verbs/generate-picture.ts`), so a request with no connection pays and then is refused.

## Why

The host is charged for a model call that can produce nothing.

## Done when

With no image connection, a picture request is refused before any model call, and a red-first test through the imagery door shows no spend row.

## Evidence

Filled at landing: what ran and where its output is.
