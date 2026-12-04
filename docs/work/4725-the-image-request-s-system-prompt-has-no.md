---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# The image request's system prompt has no writer and is dropped with no warning

## What

`ImageGenerateRequest.systemPrompt` has no production writer, and the images-API wires drop it with no warning code; the image witness table in `backends/wire/image-witness.ts` marks it dropped but nothing reports it. Wire a reader and a named drop warning, or delete the field with its readers, in both inference packages. Source: lane report `reports/lanes/2026-12-04-image-ratio-seed-4717.md`.

## Why

A request field nobody writes and no wire reports is a promise with no witness.

## Done when

Either a production caller sets it and each wire carries it or warns by name, or the field is gone from both packages and the witness tables.

## Evidence

Filled at landing: what ran and where its output is.
