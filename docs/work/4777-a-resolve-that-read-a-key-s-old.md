---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: model-facts
---

# A resolve that read a key's old secret can store its model list after the key is replaced

## What

On the agent-sdk wire, a resolve warm that read a key's old secret just before `replace` rotates it can write that secret's model list into the key's catalog after the replace has released it. The next draft listing corrects it, and it holds only model names for the same owner and key. Tie a stored catalog to the secret version it was read with, and drop a write whose version no longer matches. Source: the 4758 fix-leg report.

## Why

A replaced key can briefly list models its new secret may not reach.

## Done when

A warm that started before a replace and finished after it stores nothing, with a case that interleaves the two.

## Evidence

Filled at landing: what ran and where its output is.
