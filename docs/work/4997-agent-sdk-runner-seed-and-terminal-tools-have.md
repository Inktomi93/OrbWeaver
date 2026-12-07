---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,2,1
area: inference
lane: wt/agent-aa43573a3a44711b3
plan: model-facts
---

# Agent SDK runner, seed and terminal tools have stated-value cases

## What

Cover the agent-sdk outcomes the audit found untested: seed tool-pair folding, omission markers and role labels in `turn-input.ts`; terminal tool capture and the stop hook in `terminal-tools.ts`; the option firewall, compaction overrides and system prompt split in `translate.ts`; the init-frame check and the three error classifier tables with the finish-reason table in `verify.ts`; wire-read validation; runner fail-fast retry, result classification precedence, result error fields, max-turn floors and the wire-capture body; env refusals and missing secret; executable absence; execution scope close; catalog unreadable list, discovery and teardown timeouts and verify branches; tool error passthrough; seed frame stand-ins and unreadable totals; and session store without replace, salt ceiling and persist failure.

## Why

A wrong seed frame fails every later resumed turn with a vendor 400, and terminal tool capture writes the state plane, yet these paths never run in the suites. Findings are in `reports/test-audit/2026-12-07/` reports one and two.

## Done when

Each listed outcome has a case through `runChatTurn` on the scripted SDK child, the classifier tables are covered by a table case, and each new case is proved red against a planted break.

## Evidence

Filled at landing: what ran and where its output is.
