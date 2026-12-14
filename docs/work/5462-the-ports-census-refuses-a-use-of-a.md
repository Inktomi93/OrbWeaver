---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: package-and-domain-layering
---

# The ports census refuses a use of a needs file's type from a domain ranked at or below its owner

## What

Teach the compose edge census (`tooling/src/unwired/scans/shapes/compose-edges.ts`) and the ports census (`tooling/src/unwired/scans/shapes/ports.ts`) to refuse a use edge whose type sits in a needs file of a domain ranked at or above the consumer, while a fill edge at any rank and a downward use by a higher domain stay lawful.

## Why

A needs-file import is exempt from the domain tier rules and a fill and a use are the same import edge, so dependency-cruiser cannot see a lower domain using a higher domain's need; only the compose wiring tells them apart.

## Done when

The census reports each such use edge as refused with the owning needs file and both ranks, fixtures cover a refused upward use, a lawful fill and a lawful downward use, and a run on the real tree lists zero refused edges after the 5183 placements.

## Evidence

Filled at landing: what ran and where its output is.
