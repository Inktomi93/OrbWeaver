---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: package-and-domain-layering
---

# The move-declarations codemod checks what a ports file may import

## What

The move-declarations codemod in `tooling/src/codemods/move-declarations/` ranks the ports tier but does not refuse a move that leaves a `ports/` file importing what D367 bars it from, and it has no rule for how a domain spells a ports import (`ports/<domain>.ts` directly or a door).

## Why

The 5183 ports moves run through this codemod, so a move that writes a ports file with a barred import is caught only later by dependency-cruiser instead of refused at plan time.

## Done when

A move that would leave a ports file importing outside what D367 allows is refused with a named reason, a move that keeps it lawful applies, and the codemod writes a domain's ports import in the spelling Plan 23's design names; each has a fixture.

## Evidence

Filled at landing: what ran and where its output is.
