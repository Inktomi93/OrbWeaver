---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: B
area: buddy
plan: buddy
---

# Deleting a buddy purges its build job rows

## What

When a user deletes their buddy, remove the `buddy-build` workload rows it owns, through an op the workloads domain injects at the composition root (purge one owner's rows of one kind), never a sideways import from the buddy domain.

## Why

A live e2e found that two `buddy-build` rows outlived `buddy.delete` and carried a deleted session's id. D362 says delete purges the buddy's footprint, and the purge test covered only the buddy database and the companion row.

## Done when

After a delete, no `buddy-build` row of that user remains and no other kind's or user's rows are touched, red-first through the buddy door, with the purge test extended to the workloads table.

## Evidence

Filled at landing: what ran and where its output is.
