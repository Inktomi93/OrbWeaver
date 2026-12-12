---
kind: bug
status: doing
updated: 2026-12-12
priority: P2
challenge: B
scores: 2,1,2,1,2
area: rpg
lane: wt/agent-ae6be6cc24995591f
plan: inference-flow
---

# Every tool's input schema has an object root and the plan refuses one that does not

## What

With two or more write groups `update_party`'s schema is a bare `oneOf` with no root `type: "object"` (`packages/contracts/src/rpg/extraction.ts`, lifted in `extraction-prompt.ts`), the plan never checks a caller tool's root (`packages/inference/src/plan/structured.ts`), and the Messages API requires an object root, so on Claude the dedicated and fallback state rounds fail every turn and the flush records `failed`; `runToolRound` never falls back to the structured vehicle. Give `ChatTool` an object-root schema type, add the rule to the wire-subset rows, make the plan refuse a non-object root loudly, and keep RPG's `update_party` object-rooted. Source: `reports/code-reviewer/2026-12-11-inference-read-13-domain-seams.md` F1, L1, L9.

## Why

Games whose characters hold different trackers silently stop recording state on Claude.

## Done when

A two-write-group game records state on the Messages wire through the composed root, red first; a tool with a non-object root fails `tsc` or is refused by the plan with a named reason.

## Evidence

Filled at landing: what ran and where its output is.
