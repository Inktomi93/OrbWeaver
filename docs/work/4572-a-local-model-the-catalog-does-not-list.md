---
kind: bug
status: doing
updated: 2026-12-02
priority: P1
challenge: A
scores: 2,2,2,2,2
area: server
lane: local-hatch
plan: buddy
---

# A local model the catalog does not list cannot hatch the familiar

## What

The live scorecard could not hatch on `qwen3.8-flash-next`: the hatch needs a window the engine STATES, and it is read from cached model facts. An unlisted model has no cached facts, so the window reads estimated and the hatch refuses (`packages/server/src/domain/connection/verbs/bindings.ts:186-207`). The local scorecard line had to fall back to the listed 27b.

4519 solved this for the stage seed — the engine's own `/models` card states the window and the seed declares it — but the real connection path still reads cached facts.

## Why

A local engine's whole point is that you can point at any model it serves; the one the user just loaded is exactly the one the catalog cannot know. Refusing to hatch on it makes the familiar unusable on the machine that runs it, and the refusal blames a window the engine already stated in its own card.

## Done when

A local connection whose engine states a window in its `/models` card is treated as a stated window (detected, not estimated), so it can hatch; an engine that states nothing still refuses. A case serves a card for an unlisted model id and asserts the hatch is offered.

## Evidence

Filled at landing: what ran and where its output is.
