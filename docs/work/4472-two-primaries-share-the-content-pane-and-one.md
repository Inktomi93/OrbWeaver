---
kind: bug
status: doing
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,1,1,1,2
area: client
lane: den-copy-and-rows
plan: buddy
---

# Two primaries share the content pane, and one of them is Send

## What

The recommended answer and Send both carry the CTA lift in the content pane (frame `main-2903790-2026-12-01T21-48-49-634Z`, y=644 and y=770). `UI-Architecture-and-Layout.md:307` says Send draws no focal lift (`focal={false}`) and the census refuses a second primary there; `packages/client/src/features/buddy/components/den-console.tsx:179` does not set it and no call site in `packages/client/src` does.

## Why

Two solid primaries split the one decision the pane is asking for: answering, or writing your own.

## Done when

Send draws no focal lift, the recommended answer is the pane's only primary, and the census passes on a surface with an open ask.

## Evidence

Filled at landing: what ran and where its output is.
