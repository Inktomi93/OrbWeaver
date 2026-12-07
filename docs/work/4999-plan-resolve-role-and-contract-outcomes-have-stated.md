---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: A
scores: 3,2,1,2,1
area: inference
plan: model-facts
---

# Plan, resolve, role and contract outcomes have stated-value cases

## What

Cover the unasserted planner and resolver outcomes: quality dial to effort and temperature; preset sampler order completion and its warnings; budget clamps and every reasoning channel branch; the Anthropic wire dropping an effort it cannot spell, which today becomes undefined with no warning; structured reply enum rewrites, wildcard null drops, quoted paths and schema references; JSON extraction; structured plan refusals; item replay reasons; the cache plan provenance, invalid TTL and retention warnings; compose preset axes, refusal reasons and planned chat body; binding fold hops; preview connection ownership; availability causes; route selection refusals; effective knob readings; side-generation sampling fold, refusals and warning dedupe; attachment fit for models without file input and assistant-row files; diagnostics, backends and runtime-read refusals; forced tool rounds; structured turn retry; catalog key spellings; Gemini thought signature carriage; tool result error output; finish-reason mapping; and role handling and requirement verdicts in the capability reads.

## Why

The audit found these decisions run untested or never run, including a likely defect where an unspellable Anthropic effort is silently dropped. Findings are in `reports/test-audit/2026-12-07/` reports one, eight, nine and ten.

## Done when

Each listed outcome has a case through `resolveChat`, `composeTurn`, `runChatTurn` or the module's door with a stated value, proved red against a planted break; the silent effort drop is confirmed and fixed red-first or refuted; findings shown unreachable are narrowed by type or recorded.

## Evidence

Filled at landing: what ran and where its output is.
