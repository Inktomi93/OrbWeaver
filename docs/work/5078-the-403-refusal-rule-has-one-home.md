---
kind: work
status: doing
updated: 2026-12-08
priority: P3
challenge: B
scores: 1,1,2,1,1
area: inference
lane: wt/agent-a8da8fd3013a6c920
plan: model-facts
---

# The 403 refusal rule has one home

## What

`forbiddenAsRefusal` (`backends/http/error-classify.ts`, called twice in `backends/openai-compat/server-refusals.ts`) repeats the 403 rule that `executor.settleFailure` (`judgesTheKey`) already applies after every backend. A stream frame's 401/403 is mapped to `invalid` earlier, in `language-model/stream.ts` `frameFailure`. Removing both calls left every suite green.

Have a security review confirm the executor path covers every wire, then delete the duplicate together with its export and any unit case.

## Why

Two homes for one security rule can drift apart. The copy is unreachable by any test.

## Done when

A security review confirms the executor case covers every wire. After that, the duplicate and its export are gone, and the executor's 403 case still goes red when its rule is removed.

## Evidence

Filled at landing: what ran and where its output is.
