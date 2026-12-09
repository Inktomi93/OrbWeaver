---
kind: decision
status: open
updated: 2026-12-09
priority: P3
challenge: B
scores: 1,2,1,1,1
area: server
---

# Owner ruling: the domain template's verb, context and contract edges

## What

Rule on three domain-template edges: verbs that construct their own context (chat and rpg), verbs and the loader that build the service (import), and contract files that derive types from implementation (chat); record it in Core-0 §4. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B11.

## Why

Core-0 §4 names the slots but not these edges, and each closes a folder cycle or inverts the typed surface.

## Done when

The ruling is in Core-0 §4, and the internals-below-root and contract-no-implementation-types rules pass at zero or the ruling admits the edge.

## Evidence

Filled at landing: what ran and where its output is.
