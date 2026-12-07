---
kind: tooling
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
lane: wt/agent-ac85420d12224004a
plan: model-facts
---

# A discarded satisfies check does not count as a library read

## What

Have the unwired graph's `isCheckedValue` skip a checked value that is discarded, such as `void (plan.cfg satisfies LibType)`, for both the property-read and the identifier forms.

## Why

A discarded check hands the members to no library, yet the graph counts them as read; the review found the property form extends an older gap in the identifier form.

## Done when

A planted case with a discarded check lists the unread members, with a control where the checked value reaches the library.

## Evidence

Filled at landing: what ran and where its output is.
