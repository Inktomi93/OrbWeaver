---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: C
scores: 1,0,0,1,1
area: server
lane: capture-platform
---

# Server platform review P3 bundle from the unpushed range

## What

Fix these in the server platform: wire or delete the `buddyStep` capture filter and correct its doc against `sameStep`; stop exporting `STALE_RULE_FINGERPRINT` for a test and fix its comment; run the name and collision checks before lifting a plugin's schema in `register-plugin-tool.ts`; repoint the `register-tool.ts` cite in `results.ts`; build the check-verdict test's expectation from `stopped`; add automation-domain tests for the new rule check verbs.

## Why

Findings from the server platform slice review of the unpushed range. None blocks.

## Done when

Each named site is fixed and the touched suites pass.

## Evidence

Filled at landing: what ran and where its output is.
