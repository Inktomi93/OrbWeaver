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

# The connection editor header doubles the back control and leaves the connection unnamed

## What

`connection-editor-unavailable.tsx` hand-places a back `Button` and the connection name, so on a phone the top bar's Back to Settings sits above the editor's Back to Connections and discards the open editor, the name wraps mid-word while space sits empty, and no heading names the connection. Move it to `DetailHeader`, whose top-bar Back runs the row's own Back. Source: `reports/ux-reviewer/2026-12-04-model-facts-small-surfaces.md` P2-3, P3-4 and P3-5.

## Why

Two Backs that do different things on one phone screen, one of them losing the open editor.

## Done when

The editor uses `DetailHeader`: one Back on a phone that returns to Connections, the connection name as a heading without a mid-word break, with a CT at phone and desktop widths.

## Evidence

Filled at landing: what ran and where its output is.
