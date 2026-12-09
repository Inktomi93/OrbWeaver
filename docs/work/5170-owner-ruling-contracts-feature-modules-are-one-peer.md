---
kind: decision
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,2,1,1,2
area: contracts
---

# Owner ruling: contracts feature modules are one peer layer or an ordered cake

## What

Rule whether the `contracts/src` modules are one flat peer layer (only file cycles refused) or an ordered cake (identity, inference, preset, chat, feature modules, aggregators), and record it in Core-0 §2. An ordered cake starts by splitting chat's aggregate shapes from its base shapes. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B6.

## Why

Most top-level contracts modules form one folder cycle with many two-way pairs, and the law says nothing about their order.

## Done when

The ruling is in Core-0 §2, and for an ordered cake a folder-scope rule over `contracts/src` passes.

## Evidence

Filled at landing: what ran and where its output is.
