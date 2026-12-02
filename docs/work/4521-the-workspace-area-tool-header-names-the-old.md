---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,0
area: server
lane: loop-polish
plan: buddy
---

# The workspace-area tool header names the old set and leaves out ask_user

## What

`packages/server/src/domain/tool-use/verbs/register-agent-tool.ts:1-2` states that the buddy's workspace area holds `bash`, `write` and `edit`. The area also holds `ask_user` (`packages/server/src/domain/buddy/verbs/agent-tools.ts:310-346`), which is the tool D370 is about. A file header that names a fixed set and omits the newest member is wrong law for the next author, who will read it as the complete list.

## Why

Headers are the per-domain law here. One that enumerates a set and misses a member teaches the next change to leave it out of the next guard, and the ask is the one tool whose membership of that area matters most.

## Done when

The header names every member the workspace area holds, `ask_user` included, or stops enumerating and points at `agent-tools.ts` as the one list; no second copy of the set remains in prose.

## Evidence

Filled at landing: what ran and where its output is.
