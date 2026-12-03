---
kind: decision
status: doing
updated: 2026-12-03
priority: P3
challenge: C
scores: 1,1,1,1,1
area: buddy
lane: buddy-security
plan: buddy
---

# A pending familiar ask releases the box build exclusion

## What

Decide whether a build waiting on `ask_user` keeps the box-wide `buddy-build` exclusion in `packages/server/src/domain/buddy/workload-contributions.ts`, and record the ruling. **Ruled: no D370 amendment.** The exclusion is dropped, because it is redundant with the singular admission lock (per kind and owner) and its only remaining effect is cross-owner serialization; the starvation is the `agent` lane's single worker (`DEFAULT_LANE_CONCURRENCY = 1`, `transport/jobs/workloads-worker.ts:62`), not the held turn. The agent lane gets its own small named concurrency so two familiars can build at once; a waiting ask still occupies its own run, which is correct.

## Why

The ask now waits inside the build, so every other build on the box queues until the user answers, up to the idle ceiling. Raised by the security review of the unpushed range.

## Done when

`buddy-build` declares no box-wide exclusion, the agent lane runs two rows at once under its own named constant, D334's exclusion rule is unchanged for the kinds that need it, and a test proves a second owner's build runs while the first waits on an ask (the same owner's second build still refuses on the admission lock). No D370 amendment: the turn is still held and the answer still resumes the same build.

## Evidence

Filled at landing: what ran and where its output is.
