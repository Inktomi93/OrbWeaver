---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: client
lane: den-regressions
plan: buddy
---

# "Waiting on the user" is derived twice, so the question and its state can disagree

## What

The console takes the choices from the transcript (`openChoices(transcript)` → `openAskOf`, `packages/client/src/features/buddy/components/den-console.tsx:86`) and the asking state from the session list (`state === "asking"`, `:88`, read in `hooks/use-den-session.ts:45`).

Two consequences follow. On the agent-sdk wire the server reads asking before any step is stored (D370's known limitation), so the console shows no question while the session waits. And a build cancelled at its question keeps the assistant entry's call with no tool result, so `openChoices` still offers choices while `asking` is false — a tap then sends a bare label as a new prompt.

## Why

This is the 4463 bug class in a new place: one fact with two derivations, and the two disagree exactly when the person is watching. A stale choice on a dead build is worse than no choice, because it looks like an answer the familiar is still waiting for.

## Done when

One derivation of the open question and its state feeds both the prompt and the disabled state; the question renders while the server waits even with no stored step (or the console says why it cannot), a dead build's choices are inert or gone, and a case covers both wires plus the cancelled build.

## Evidence

Filled at landing: what ran and where its output is.
