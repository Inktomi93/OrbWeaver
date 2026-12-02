---
kind: bug
status: doing
updated: 2026-12-02
priority: P1
challenge: A
scores: 2,2,3,2,2
area: server
lane: engine-audit-fixes
plan: buddy
---

# The ask tool's description still tells the model its turn ends, contradicting D370

## What

`packages/server/src/domain/buddy/substrate/prompt.ts:120` describes `ask_user` as ending the turn, with the user's reply starting the next one. That is the pre-D370 behaviour: the call holds the turn, the answer is the call's result, and the build continues (`agent-tools.ts:335-340`, `docs/adr/0370-buddy-ask-holds-the-turn.md`). The model reads the stale version on every turn.

## Why

This is the one place a stale comment teaches behaviour rather than describing it: a model told its turn ends at a question plans around a new turn instead of the held one, which is exactly the shape D370 removed.

## Done when

Every description of `ask_user` in the prompt and the tool definition says the call holds the turn and the answer resumes it, with no 'ends your turn' left anywhere the model reads; a case asserts the text the model receives names the hold.

## Evidence

Filled at landing: what ran and where its output is.
