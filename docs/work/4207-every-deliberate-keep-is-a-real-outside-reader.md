---
kind: tooling
status: doing
updated: 2026-11-28
priority: P2
challenge: B
area: tooling
lane: claude-b
plan: unwired-code
---

# Every deliberate keep is a real outside reader, not a scanner gap

## What

tooling/src/unwired/deliberate.ts keeps members by reason class; several classes record reads the graph cannot follow rather than readers outside the product: dev-bridge reads (AGENT_READ, AGENT_CALLED, AGENT_PROJECTION) that the owner ruled count as product reads, raw SQL and string reads (RAW_KV_INSERT, TABLE_SCOPING_CHECK, CEL_ENV, CARD_ROUND_TRIP, CONTENT_CLASS_PAIR, KIND_PER_USE, SETTLE_SIGNAL, STATED_REASON), code kept for unbuilt agent principals (DORMANT_AGENTS), and keeps that cite only a date (PLUGIN_RAW_METADATA).

## Why

Owner ruling: a verified false positive gets a tool fix, never a deliberate row, and a keep that hides a scanner gap hides every later member of the same shape.

## Done when

Each entry is sorted: a real outside reader under D360 with its pick-by-name read verified stays; a read the graph cannot follow becomes a graph fix with a red-first planted case and the entry is deleted; code kept for unbuilt work is wired, deleted, or tied to its plan item; every remaining reason cites an ADR or law line; a whole-tree graph run shows the deleted entries' members credited, not listed.

## Evidence

Filled at landing: what ran and where its output is.
