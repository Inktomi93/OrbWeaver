---
kind: work
status: open
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: buddy
plan: buddy
---

# The familiar has no sampler intent of its own, and chat's preset never reaches it

## What

A chat turn's samplers come from that chat's resolved preset, folded into a `UserIntent`. The familiar's do not: the loop passes a constant `STEP_INTENT = { carryReasoning: BUDDY_CARRY }` (`packages/server/src/domain/buddy/verbs/loop.ts:173,469`), so the build's temperature, top-p, penalties, effort and stop are whatever the CONNECTION's capability and provider defaults say, with no preset in the path and no control anywhere in the Den or Workshop. The connection's page shows the capability's sampler ranges; the Den shows none. So the honest answer to 'whose preset is the familiar using' is neither the chat's nor its own — it is the connection's default, and nothing in the product says so. This is the muddle: decide and build one home. Either the buddy role holds its own preset (resolved like a chat's and edited where the familiar is edited), or the product states that a familiar samples on the connection's defaults and offers no knob. Whichever is ruled, 4467's step record must name the values and their source so the answer is legible per step.

## Why

A tool-calling build wants cooler sampling than a prose chat, and today the person cannot tell whether their chat preset, the connection, or nothing at all is deciding how the familiar writes.

## Done when

The ruling is recorded where buddy law lives (D364 amendment or a new ADR — the plan's design.md is at its byte cap); if the familiar gets a preset, it is bound like a chat's and the Den edits it, and a build's step record names the resolved values with that home as their source; if it does not, the Den says in one line that the familiar samples on the connection's defaults and links the connection; a test asserts the step record's sampler source matches the ruling in both directions.

## Evidence

Filled at landing: what ran and where its output is.
