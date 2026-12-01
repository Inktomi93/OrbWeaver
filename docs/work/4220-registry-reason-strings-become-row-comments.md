---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: D
scores: 1,0,0,0,0
area: client
plan: unwired-code
---

# Registry reason strings become row comments

## What

DeviceLocalClassification.why (packages/client/src/state/device-local-registry.ts) and UnclaimedSettingsKey.reason (packages/client/src/state/config-section-partition.ts) are runtime strings nothing reads.

## Why

D107 wants a stated reason per row; a member no code reads is the wrong carrier.

## Done when

Each row's reason is a comment on the row and both members are deleted.

## Evidence

Filled at landing: what ran and where its output is.
