---
kind: plan
status: active
updated: 2026-12-13
rank: 28
---

# Every message field has one named bound, refused at one boundary

## Goal

Each stored or listed message field has a bound named in one place, counted in one unit, refused at the write boundary, and shown to the user as an honest refusal.

## Shape

Each item gets re-derived against the tree first. One home holds the bound constants and the counting unit. Each write boundary reads them, and a case per field shows the refusal.

## Rejected

One line per option and the reason it lost.

## Coupled sites

Every file a lane must touch, one line each.

## Test plan

Each red-first test and its planted control; the suites that run.
