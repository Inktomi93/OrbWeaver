---
kind: tooling
status: open
updated: 2026-11-28
priority: P3
challenge: B
area: tooling
plan: unwired-code
---

# Unwired resolver residue: raw property calls, alias walks and name-text matches

## What

After the one-resolver change: 28 raw getPropertyOfType calls remain outside the resolver; alias-following is done three ways; the graph does not credit a { ...base, turn } write; params relaysOwnName and writtenKey still match by name text; removed-keys classes a variable sent to both a removed and a kept shape as other; union-slots' symbol lookup (declaredSites, symbolSites, targetOf) bypasses the resolver; plugin macros build their invocation at depth 0 (plugin-macros.ts:189).

## Why

Each bypass is a place the tool's name-to-member answers can disagree with the resolver's.

## Done when

Each site routes through the resolver or records why it cannot, with a red-first case per behavior change; plugin macros take the assembling turn's depth.

## Evidence

Filled at landing: what ran and where its output is.
