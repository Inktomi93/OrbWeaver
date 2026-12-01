---
kind: work
status: doing
updated: 2026-12-01
priority: P2
challenge: A
scores: 2,2,2,2,3
area: buddy
lane: bridge-guest
plan: buddy
---

# The bridge stops at the loop and the workbench, not the guest, the automation or the child

## What

4442's owner-gated ring now records loop steps, workbench commands, refusals and the wire capture under one `BuddyStepRef`, and `__orb.buddy(id)` reads it. Three things a build actually touches still sit outside it: the plugin guest (QuickJS RPC calls, its console, its refusals — reachable only through `__orb.pluginLog` for an installed plugin), the automation cascade (what fired, at what depth, why it stopped — only the debug route knows), and the sandboxed bash child's own frames (the run's commands are recorded, but a broken frame or an interpreted refusal inside the child is not). Add them as record kinds on the SAME ring and the same step ref, so one read explains a build: which guest call refused and why, which automation fired and how deep it resolved, which child frame ended a run. No new surface, no second ring.

## Why

The bridge is the only way to see a build without a browser; a build's three most opaque subsystems are still outside it, so the ring answers the easy half and the person is back to reading logs.

## Done when

A guest RPC refusal, an automation fire with its depth, and a bash child's ending each appear as a record kind on the existing ring keyed by `BuddyStepRef`; `__orb.buddy(id)` returns them in order with the loop's records; a test drives one of each and asserts the code/depth/exit is named rather than swallowed.

## Evidence

Filled at landing: what ran and where its output is.
