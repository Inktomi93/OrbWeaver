---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: connection
plan: inference-flow
---

# A refused first bind leaves the role unbound, not chosen none

## What

After 5372, a refused first bind (no binding row before) may leave a row with an explicit null connection after the undo, and the seed never overwrites an explicit null, so an unbound role could read as chosen none. Probe it through the door; if real, make the undo delete a row it created rather than null it. Source: `reports/lanes/2026-12-12-cs31-undo-newer-write.md` flags.

## Why

An explicit none the user never chose stops the seed from filling the role.

## Done when

A door case refuses a first bind, undoes it, and shows the seed still fills the role, or the probe shows the state cannot occur.

## Evidence

Filled at landing: what ran and where its output is.
