---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: server
lane: audit2-server
plan: buddy
---

# The step record's sampler read omits the posture every backend sends

## What

`packages/server/src/domain/buddy/verbs/loop.ts:517` resolves the step's knobs without `posture`, while every backend passes `{posture: req.posture}` on the wire. The two agree today only because `toChatRequest` does not project `posture`; a change that starts projecting it makes the recorded readout disagree with the request.

## Why

The step record exists so a person can see exactly what was sent. A readout built from a different argument set agrees by accident, and the accident is one projection change away from lying.

## Done when

The record's resolve call passes the same posture the wire does, or a case proves the two cannot diverge when `toChatRequest` projects it.

## Evidence

Filled at landing: what ran and where its output is.
