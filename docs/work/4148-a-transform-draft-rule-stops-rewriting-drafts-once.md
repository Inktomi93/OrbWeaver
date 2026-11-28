---
kind: bug
status: open
updated: 2026-11-28
priority: P2
challenge: B
area: automation
plan: authorization-and-visibility
---

# A transform_draft rule stops rewriting drafts once its author no longer hosts the room

## What

The draft-rewrite path (transform_draft in packages/server/src/domain/automation/engine/prompt-transforms.ts) never re-checks that the rule's author still hosts the room, so a rule keeps rewriting other members' drafts after its author leaves or loses host.

## Why

A former host keeps editing what current members send, which crosses the room's authority boundary.

## Done when

transform_draft checks the author's current host standing before each rewrite, and a two-user int test shows a rule stops rewriting after its author stops hosting (red first if the hole is real).

## Evidence

Filled at landing: what ran and where its output is.
