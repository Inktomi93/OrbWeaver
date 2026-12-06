---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: D
scores: 1,0,0,1,0
area: client
plan: model-facts
---

# A message's provider response id is shown in its metadata row

## What

With the cost-reveal button deleted, `MessageView.generationId` (the provider's response id) has no client reader (deja:46c4a72e-b143-4127-90fd-269d7193fc55). The owner asked for metadata that helps debugging; the response id is the handle a vendor support ticket asks for, and 4831 adds the request-id headers beside it.

## Why

A sent field with no reader is unused; this one has a clear debugging use.

## Done when

The message metadata row shows the response id under the existing message-id toggle, copyable, with a CT; or, if 4831 stores request-id headers first, both show together.

## Evidence

Filled at landing: what ran and where its output is.
