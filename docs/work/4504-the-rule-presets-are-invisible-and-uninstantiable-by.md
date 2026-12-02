---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,2,2,2,1
area: server
lane: rule-authoring
plan: buddy
---

# The rule presets are invisible and uninstantiable by the familiar

## What

`RULE_PRESET_IDS` holds the shipped preset catalogue (`packages/contracts/src/automation/presets.ts:32`), and a preset is minted by its own verb that derives the rule's scope from the preset and keeps its lineage (`packages/server/src/domain/automation/verbs/create-rule-from-preset.ts:63,100`).

The familiar cannot reach any of it: its proposal carries no preset id, and `automationRuleEditableSchema` has no field for one (`contracts/src/automation/index.ts:1020-1032`). So the catalogue the library is built around does not exist in the familiar's world, and a request the presets already answer ('recap me when I come back after a break') gets a hand-written rule instead of the preset whose scope and defaults were designed for it.

## Why

The presets are the engine's own vocabulary for the patterns it supports. A familiar that knows them can answer 'is there a preset for that?' — which is what a person asks a familiar — and can mint the tested shape rather than a near-miss. The scope derivation and lineage are the preset's, so minting through it also keeps the library's own bookkeeping true.

## Done when

The familiar can list the presets by what they do and propose one; approval mints through the preset's own verb, so the scope is derived and the lineage kept; a test mints a preset from a buddy proposal and asserts the rows equal the ones the library's own mint writes, then shows the same request answered with the preset rather than a raw rule.

## Evidence

Vocabulary ruling already stated in the rule-preset picker's own header, now carried by `docs/law/vocabulary-map.md`: an automation pattern is a **rule preset** wherever it is named; bare "preset" is the generation config and, inside the Den, the familiar's own turn preset (`buddy.preset`). Every string this item adds says "rule", because a buddy turn can hold both at once and a reader cannot tell them apart otherwise.
