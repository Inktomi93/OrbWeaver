---
kind: bug
status: doing
updated: 2026-12-12
priority: P2
challenge: B
scores: 2,1,2,1,1
area: plugins
lane: wt/agent-a85ede1656c9f3c44
plan: inference-flow
---

# A provider definition's key does not change when a plugin reorders a record

## What

`providerDefinitionKey` in `packages/contracts/src/inference/providers.ts` is `JSON.stringify(def)`, and record leaves (`samplerKeys`, `samplerAliases`, `inputByModality`, `regionMultipliers`) keep the author's key order, so a plugin release that only reorders one is refused at activation for every owner who claimed the provider (`conflictingProviderDefinition`) and flagged for re-consent; the claim is permanent under D265. Switch to `stableStringify`; the boot rehash handles the hash change. Source: `reports/code-reviewer/2026-12-11-inference-read-10-contracts-b.md` P2.

## Why

A cosmetic plugin update locks every claiming owner out of that provider.

## Done when

A definition whose records differ only in key order yields the same key, proven red first, and an existing claim survives the rehash.

## Evidence

Filled at landing: what ran and where its output is.
