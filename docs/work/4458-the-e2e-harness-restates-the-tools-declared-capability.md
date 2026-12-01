---
kind: work
status: doing
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
lane: board-followups
plan: buddy
---

# The e2e harness restates the tools-declared capability the snap stage now owns

## What

`af07535478` gave the snap stage one production home for the declared capability and the provider/model grammar (`tooling/src/floor/http/local-engine.ts`, `tooling/src/floor/process/operator-keys.ts`). `tests/e2e/support/trpc.ts` still declares its own `TOOLS_DECLARED_CAPABILITY`, so the same wire shape has two homes and a change to it can land in one and not the other. Import the production one and delete the copy.

## Why

Two homes for one declared capability is the duplication the house refuses; the e2e harness and the snap stage must hatch on the same capability or the two drives prove different things.

## Done when

`tests/e2e/support/trpc.ts` imports the capability from its production home and declares no copy; the buddy live suite still hatches and the snap stage's tests still pass; a grep finds one declaration.

## Evidence

Filled at landing: what ran and where its output is.
