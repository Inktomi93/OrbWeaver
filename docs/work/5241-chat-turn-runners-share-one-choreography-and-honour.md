---
kind: work
status: doing
updated: 2026-12-11
priority: P2
challenge: S
scores: 3,2,2,2,3
area: inference
lane: wt/agent-a2e668d5f4f066138
plan: model-facts
---

# Chat turn runners share one choreography and honour the planner's decisions

## What

Give the four hosted chat runners (`openai-compat/chat.ts`, `openai-compat/responses.ts`, `anthropic-messages/chat.ts`, `google/chat.ts`) one shared turn choreography (first-delta commit, response headers, retry options, the finish and span tail) beside `finishedTurn`; apply `systemMinTokens` on every cache-marking wire; delete Anthropic's ungated `disableParallelToolUse` branch so `turn.parallelOff` decides; one home for the verbosity drop and served-tier reading; Google validates extras like Anthropic; `includeBody`/`excludeBody` apply on every wire; Responses warns when it withholds prior reply media. Findings: `reports/sweep/2026-12-11-dup-*.md`.

## Why

The runner skeleton is copied four times and has drifted, and backends re-decide what the planner already decided, so a fix on one route misses its siblings.

## Done when

Each listed finding is fixed with a test red without it, or refused with path:line evidence, and the four runners share one choreography home.

## Evidence

Filled at landing: what ran and where its output is.
