---
kind: work
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,2,1,1,2
area: contracts
blocked: on 5183
plan: package-and-domain-layering
---

# Contracts modules form an ordered cake: identity, inference, preset, chat, feature modules, aggregators

## What

Owner ruling, answering the question on how the `@orb/contracts` modules relate: "Full ordered cake" (deja:61275a0a-0c69-4e70-a7df-96caa953232b). Record in Core-0 §2 that `contracts/src` modules form an ordered cake, identity below inference below preset below chat below the feature modules below the aggregators, every edge pointing down. Split chat's aggregate shapes from its base shapes first, then order the rest by codemod, and add a folder-scope rule over `contracts/src` that refuses an upward edge. 5169 (inference imports chat and preset) is the first slice. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B6.

## Why

Most top-level contracts modules form one folder cycle, the base vocabulary imports up into feature modules, and the law stated no order.

## Done when

Core-0 §2 states the order, no `contracts/src` module imports one above it, and the folder-scope rule refuses a planted upward edge.

## Evidence

Filled at landing: what ran and where its output is.
