---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: C
area: buddy
plan: buddy
---

# Workspace caps hold on restore and the js abort reaches the guest end to end

## What

Familiar backup restore writes workspace rows without checking `BUDDY_WORKSPACE_CAPS`, and the broker hop that ends a `js` guest on a run's abort has no end-to-end test (only `evalGuest` is tested).

## Why

A restore can exceed the caps the workbench enforces, and an untested abort path can regress silently.

## Done when

Restore refuses a backup past the caps by name, and an end-to-end case aborts a run mid-`js` and shows the guest ends.

## Evidence

Filled at landing: what ran and where its output is.
