---
kind: tooling
status: open
updated: 2026-12-08
priority: P2
challenge: A
scores: 2,2,2,1,2
area: inference
plan: model-facts
---

# Inference modules reach siblings only through their doors

## What

- Add an `inference-sibling-door` rule to `.dependency-cruiser.ts`, shaped like `domain-sibling-front-door`. It judges every import, relative or aliased. A target passes when it sits in the importer's own module, is that module's door, or is a file directly under a grouping area.
- Build the grouping list from `INFERENCE_AREAS.grouping` in `tooling/src/eslint/inference-tiers.ts`, not a hand list. Admit only module-level doors, so a nested door such as `backends/agent-sdk/session/index.ts` stays internal.
- Add a twin rule for loose grouping files as importers (`plan/compose.ts`, `plan/role-floor.ts`, `backends/dispatch.ts`).
- Give `backends/language-model/` a door.
- Rule which of `backends/http/` and `backends/wire/` is the floor. The other stops importing it.
- Fix every hit: add the missing door export, or move code that sits in the wrong tier. Check each reach from `resolve/` and `roles/` into `capability/` and `catalog/` internals; code only `resolve/` uses may belong in `resolve/`.

## Why

`tooling/src/eslint/inference-tiers.ts` says a directory area is one module behind its door, but no rule checks it. policy `package-subpath-crossing` judges aliased subpath imports only, and policy `package-parent-climb` allows a relative climb, so a deep relative import into a sibling's files passes. Server and client already have this rule.

## Done when

The rule is in `.dependency-cruiser.ts` with no exemptions, and `pnpm depcruise` passes with it. The layout section of `docs/law/inference-model-facts-detail.md` states the rule beside the tier sentence. Land it after 5124 and before 5130.

## Evidence

Filled at landing: what ran and where its output is.
