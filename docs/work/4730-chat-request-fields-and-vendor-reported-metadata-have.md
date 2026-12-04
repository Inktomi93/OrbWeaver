---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: B
scores: 2,1,1,2,2
area: inference
plan: model-facts
---

# Chat request fields and vendor-reported metadata have no per-wire witness table

## What

The design's first two seam tables exist only for images (`backends/wire/image-witness.ts`). Build them for chat in the rebuilt package: every field a chat request can state, derived from the request type with an `Exclude` check that must be `never`, with a total per-wire verdict (`carried` or `dropped: <reason>`) walked by one case per wire against the captured body and the returned warnings; and every metadata field a vendor reports (Google prompt feedback, safety ratings, continuation token, service tier, Anthropic signature and context management, OpenAI service tier), with its reader or a stated reason it is unread. See `docs/plans/model-facts/design.md` "The one shape this plan deletes".

## Why

Silent drops were found one at a time by review; the table makes a new request field or a new wire fail `tsc` until someone states what happens to it.

## Done when

A new field on the chat request type and a new wire each fail `tsc` until their witness row exists; one case per wire asserts every carried field reaches the body and every dropped field returns a named warning; the vendor metadata table names a reader or a reason for each field.

## Evidence

Filled at landing: what ran and where its output is.
