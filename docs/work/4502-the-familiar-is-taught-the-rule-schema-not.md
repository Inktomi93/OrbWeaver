---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: server
lane: rule-authoring
plan: buddy
---

# The familiar is taught the rule schema, not the engine

## What

`describe_rule` answers with `jsonSchemaOf(buddyRuleProposalSchema)` plus `BUDDY_OFFERED_TRIGGERS` (`packages/server/src/domain/buddy/verbs/expert-tools.ts:124-132`). That is the SHAPE of a proposal: field names, types, defaults.

It is not the engine. The model is never told what a predicate may read for a given trigger (the fact each bus event resolves, `packages/server/src/domain/automation/substrate/fact-resolver.ts`), which actions exist and what arguments each takes (`automationActionViewSchema`), what the CEL dialect's variables are and that a global rule may not read a room, how cooldown and fires-per-hour and automation depth interact, or what each trigger means in the host's words.

`check_condition` validates a condition after it is written, which catches a bad predicate but cannot teach a good one. The settings side already solved this: `find_settings` and `explain_setting` read `CONFIG_CATALOG` and fail registration when a proposable setting has no teaching (`expert-tools.ts:140-146`, `catalogServedGaps`).

## Why

Without the fact fields and the action catalogue the familiar can only guess at a rule that will pass the parser, which is why it writes plausible rules that do not run. The knowledge belongs beside the schema it describes, not in a prose paragraph that drifts from `contracts/src/automation`.

## Done when

`describe_rule` answers, from the engine's own contracts: the whole trigger vocabulary with what each trigger's fact carries and which fields a predicate may read; the action catalogue with each action's arguments; the CEL context (including the no-room rule for a global rule); and the budget fields' meanings. A trigger or action added without its teaching fails a test the way a proposable setting without a catalog leaf fails registration, so the two cannot drift.

## Evidence

Filled at landing: what ran and where its output is.
