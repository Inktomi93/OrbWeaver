---
kind: decision
status: doing
updated: 2026-11-29
priority: P2
challenge: C
area: buddy
lane: wt/agent-a063af35c0f6b4772
plan: buddy
---

# The buddy's settled rulings each have a ledger row

## What

Write ADRs for the buddy plan's Shape rulings that no ledger row holds yet: opt-in and instance toggle, one buddy per user and owner-only doors, the buddy connection role with background spend, the one QuickJS engine and just-bash with javascript, python and sqlite3 off, the separate workspace database, the fixed tool set over custom commands, notifications instead of auto-open, starter grants through normal consent, the measured build cap, and same-user restore.

## Why

`docs/plans/buddy/design.md` Shape says each ruling needs a ledger row before stage 1 builds on it, and the ledger wins over every other doc.

## Done when

Each Shape ruling cites its ADR (amending D60 where it already rules), related rulings share one ADR rather than one per bullet, the plan's Shape links them, and the doc check and citation tests pass.

## Evidence

Filled at landing: what ran and where its output is.
