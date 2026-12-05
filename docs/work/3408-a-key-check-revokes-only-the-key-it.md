---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,2,1,1
area: connections
plan: model-facts
---

# A key check revokes only the key it sent

## What

The key check on a saved connection (`packages/server/src/domain/connection/verbs/diagnostics.ts`) records a rejection through `packages/server/src/domain/credentials/verbs/record-probe-outcome.ts`, which revokes by credential id alone. A key replaced while the check is in flight can be struck by the old key's answer. The chat strike is already bound to the key material (`strikeCredentialExecution` in `packages/server/src/domain/credentials/persistence/queries.ts`); the probe path should take the same material check. The check at add holds no stored key and only returns `keyRefused` to the client.

## Why

A good replacement key reads as rejected until the next check.

## Done when

A rejection strikes the stored key only when it is still the key the check sent, and a test replaces the key mid-check.

## Evidence

Filled at landing: what ran and where its output is.
