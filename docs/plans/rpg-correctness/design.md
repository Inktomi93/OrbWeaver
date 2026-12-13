---
kind: plan
status: active
updated: 2026-12-13
rank: 27
---

# RPG writes are serialized, bounded and honest in a shared room

## Goal

Two players writing the same sheet, config or tracker never lose a write; stored RPG state has bounds; and a paused or aged rule tells the user why.

## Shape

Each item gets re-derived against the tree first, because the rpg engine has moved to domain/rpg. The read-modify-write races are fixed first with composed red cases, then the storage bounds, then the rule surfaces.

## Rejected

One line per option and the reason it lost.

## Coupled sites

Every file a lane must touch, one line each.

## Test plan

Each red-first test and its planted control; the suites that run.
