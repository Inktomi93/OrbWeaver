---
kind: work
status: doing
updated: 2026-12-01
priority: P2
challenge: A
scores: 2,2,2,2,2
area: client
lane: resolve-explain
plan: buddy
---

# The connection's page shows its facts but not what it resolved to for a task

## What

Settings -> Connections shows a connection's editable facts and whether each is estimated, and the Den's refusal copy now sends a person there to state a window (4460). Neither shows what that connection RESOLVES to for the task that matters — the buddy's chat, a summarize, an image — or which of those facts came from the row, the probe, the catalog or a preset. With `resolveExplain` (the sibling item) answering that, surface it: on the connection's own page, one read-only block naming the task, the values a turn would send, and the source of each, with an estimated value stating the size it would run at. `__orb.connection(id)` may read the same answer for a dev drive, and it never invents a value the resolver did not return.

## Why

A person debugging a familiar currently edits a window in Settings and hopes; the same page should say what the build will actually be told, for the task it will run.

## Done when

A connection's page names the selected task's resolved window (stating when it is an estimate), its samplers and its tool/structured facts, each with its source, and a CT drives a row with a declared window and a hosted row with a catalog window and asserts the source words differ; nothing renders a value the resolver did not return.

## Evidence

Filled at landing: what ran and where its output is.
