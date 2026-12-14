---
kind: work
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,2,1,1,2
area: contracts
blocked: on 5183
plan: package-and-domain-layering
---

# Contracts modules form an ordered cake: identity, inference, preset, chat, feature modules, aggregators

## What

Owner ruling, answering the question on how the `@orb/contracts` modules relate: "Full ordered cake" (deja:61275a0a-0c69-4e70-a7df-96caa953232b). Owner confirmed table A (deja:97933d8c-900f-4f62-977c-25fff656bf66), lowest first: `identity`, `rpc`, `prose-slot`, `versioned-config`, `card-face`, `theme`, `tag`, `uploads`, `word-lists`, `events`, `extraction`, `assets`, `session`, `diagnostics`, `tool-use`; then `inference`, `providers`, `credentials`, `role-clients`; then `preset`; then `chat`; then the feature modules (`auth-config`, `automation`, `buddy`, `character`, `databank`, `discovery`, `embeddings`, `imagery`, `notifications`, `persona`, `plugin`, `refinery`, `regex`, `roster-preset`, `rpg`, `search`, `world-info`); then the aggregators (`settings`, `settings-catalog`, `workloads`, `prose`, `refusal`, `stream`, `portability`, `import`, `stats`, `debug`, `user-bus`, `index.ts`). Chat's reads of `rpg`, `search`, `regex`, `databank`, `world-info` and `imagery` move into those modules' types or into chat's own port types per 5183. Record the order in Core-0 §2, hold it in a contracts tiers table in shared facts, and generate one rule per band plus a contracts folder-cycle rule. 5169 (inference imports chat and preset) is the first slice. Measured upward edges and their sites: the cake lane's `cbcake-dependency-cake.md`, section C. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B6.

## Why

Most top-level contracts modules form one folder cycle, the base vocabulary imports up into feature modules, and the law stated no order.

## Done when

Core-0 §2 states the order, no `contracts/src` module imports one above it, `folder-cycle-contracts` is on at zero, and the generated band rules refuse a planted upward edge.

## Evidence

Filled at landing: what ran and where its output is.
