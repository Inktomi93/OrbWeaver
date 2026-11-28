---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: client
lane: wt/agent-a75b59cf13d5268a1
plan: unwired-code
---

# Product batch review residue: refinery pick clobber, two-write background pick, SDK constants and small gaps

## What

From the product batch review: the refinery Setup tab sends the whole stageConfig on each pick, so two picks within one round trip lose the first (no CT mounts the bus to see it); a background pick is two writes (adopt, then the appearance patch); FIRST_PARTY_API_PROVIDER and SUBSCRIPTION_KEY_SOURCES are plain strings not checked against the agent SDK's types; dropping a first pass's runner events survives every 4074 test; the add-connection headers field silently drops a line with no colon; after the intent strip a failed turn's record takes reasoningEffort from the unfiltered preset value; live-context-cutoff.spec.ts still describes the per-send intent.

## Why

Each is a small lost choice, a silent drop or a record that can name something the model never received.

## Done when

Each is fixed with a test that fails before, or recorded with its reason: a narrow stage-config delta or a queued pick, one write per background pick, SDK-typed constants, a runner-events assertion, a refused malformed header line, the record reading the sent effort, and the spec comment corrected.

## Evidence

Filled at landing: what ran and where its output is.
