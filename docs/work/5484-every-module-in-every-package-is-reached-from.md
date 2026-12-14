---
kind: work
status: open
updated: 2026-12-14
priority: P2
challenge: A
scores: 3,2,2,1,2
area: tooling
plan: package-and-domain-layering
---

# Every module in every package is reached from outside only through its front door

## What

Inventory every directory module under `packages/*/src` and say whether it is a container of modules or a module itself. Give every module a front door `index.ts`; `client/dev`, `client/routes` and `inference/roles` have none today. Then add one dependency-cruiser rule family that refuses an import from outside a module into anything but its door, in every package, and turn it on at zero, with each existing site fixed rather than excepted. Fold the existing door rules (`client-feature-front-door`, `domain-feature-front-door`, `inference-sibling-door`) into that family where they say the same thing.

## Why

The owner ruled that import rules should be locked down nearly everywhere. Door rules cover only client features, server domains and inference siblings today, so modules without a door are reached by deep relative paths, and the codemod speller has to guess which form is legal.

## Done when

Every module has a front door, the rule family refuses a deep import into any module in any package, and depcruise reports zero violations with no exception added for an existing site.

## Evidence

Filled at landing: what ran and where its output is.
