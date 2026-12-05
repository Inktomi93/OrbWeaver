---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# The agent-sdk catalog cache is shared across owners

## What

One agent-sdk catalog cache serves every owner (`backends/agent-sdk/index.ts`, `mirror.ts`), so for its lifetime another owner sees one owner's failure reason, and an invalid key can list as healthy from another owner's cached success. Key the cache by owner and sign-in. Source: `reports/code-reviewer/2026-12-04-agent-sdk-api-key-security.md` F3.

## Why

A cached result from one owner's credential answers for another owner's.

## Done when

The cache is keyed by owner and credential, with a case that two owners with different keys see their own results.

## Evidence

Filled at landing: what ran and where its output is.
