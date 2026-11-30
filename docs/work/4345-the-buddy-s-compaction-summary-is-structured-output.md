---
kind: work
status: open
updated: 2026-11-30
priority: P2
challenge: A
area: buddy
plan: buddy
---

# The buddy's compaction summary is structured output

## What

Make compaction return a typed object instead of seven prose sections: decisions with reasons, ruled out, the user's rulings quoted, the proving state, acceptance status, open questions and the next step. The host validates it and retries once on a missing required section, and the stored row renders from the object.

## Why

Today a summary that drops its next step or its ruled-out list is carried forward silently, and the host cannot check it without parsing prose.

## Done when

An invalid summary is retried, then refused with the session left uncompacted. A valid one renders the same row content as today, and resume stays byte-stable.

## Evidence

Filled at landing: what ran and where its output is.
