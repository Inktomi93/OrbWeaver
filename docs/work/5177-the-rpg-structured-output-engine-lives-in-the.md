---
kind: work
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,1,1,1,1
area: contracts
plan: package-and-domain-layering
---

# The rpg structured-output engine lives in the rpg domain

## What

Move the server-only exported functions in `packages/contracts/src/rpg/extraction.ts`, `extraction-prompt.ts`, `structured-patch.ts`, `structured-round.ts`, `tools.ts`, `tracker.ts`, `profile.ts`, `actor.ts` and `ruleset.ts` into `packages/server/src/domain/rpg`. Keep in contracts the shapes the client or db read (`RpgPopulatePart`, `RpgToolCallVerdict`, `RpgRecordedToolCall`, `ROLL_DICE_TOOL_NAME`, `rollDiceToolResultSchema`). Evidence: `reports/code-reviewer/2026-12-09-contracts-package-audit.md`, F1.

## Why

The model-output repair engine and its prompt text run only in `server/domain/rpg`, yet every contracts consumer loads them.

## Done when

No function in `packages/contracts/src/rpg` has one consumer package, and the rpg suites pass.

## Evidence

Filled at landing: what ran and where its output is.
