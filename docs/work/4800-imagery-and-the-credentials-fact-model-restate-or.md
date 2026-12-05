---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,1,1,1
area: server
plan: model-facts
---

# Imagery and the credentials fact model restate or re-export what they import

## What

`packages/server/src/domain/imagery/contract/service.ts` redeclares `ImageGenerateRequest` field by field and imports the original under a rename, with a stale reason; `packages/client/src/features/credentials/lib/connection-fact-model.ts` renames `grouped` and `tokens` on import, re-exports them under the original names and forwards five `#lib` types; `packages/client/src/lib/connection-roles.ts` aliases `MODEL_ROLES_ADDRESS`. Sites: the alias audit report, server and client readers.

## Why

A re-declared type and a forward are each a second home.

## Done when

Imagery imports `ImageGenerateRequest` from `@orb/inference` and keeps only its warning projection, the client readers import from `#lib`, one model-roles constant remains, and the imagery and credentials suites pass.

## Evidence

Filled at landing: what ran and where its output is.
