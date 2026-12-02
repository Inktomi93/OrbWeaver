---
kind: tooling
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,2,0,2,1
area: tests
lane: tail-work
plan: buddy
---

# Component tests run the Den and the hatch with motion on

## What

The CT census audits emulate reduced motion on every audit, and the Familiar group audits hatch the shared root first, because the Den's animated sprite kept the page from going quiet. The Den and the hatch are therefore never audited with their animation running, which is how most users see them.

## Why

An audit that only passes with motion off hides layout or focus defects that appear while the sprite animates.

## Done when

The audits run with motion on, settling on a signal the sprite gives rather than global quiet, and a case fails when an animating Den breaks an audit rule; reduced motion stays covered by its own cases.

## Evidence

Filled at landing: what ran and where its output is.
