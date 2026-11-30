---
kind: work
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: buddy
plan: buddy
---

# The familiar hears what the user did with its proposals

## What

An apply or a reject of the familiar's proposals is recorded only as a snapshot, and snapshot history does not reach the loop's context, so on its next turn the familiar cannot tell whether the user applied or rejected what it proposed. Name each outcome in the turn context from the host's own rows, as the compaction's open state already does for pending approvals.

## Why

A familiar that never learns a change was rejected proposes it again.

## Done when

After the user rejects a proposal, the familiar's next turn context names that rejection, and after an apply it names the apply; a scripted-edge loop test reads the context.

## Evidence

Filled at landing: what ran and where its output is.
