---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: tooling
lane: wt/agent-a6cdc097c3e7fa7de
plan: unwired-code
---

# Composition-root settle members get a ruled reader or leave

## What

ServicesResult.settleBackground (packages/server/src/entry/compose/services.ts) is read by the testkit and the seed tooling; ShareGraph.settle (packages/server/src/domain/share/contract/composition.ts) only by the test harness settleSharing.

## Why

A test-only reader is a production gap or dead code; the seed tooling is the product's dev tooling and reads settleBackground.

## Done when

Ruled: settleBackground counts as read through the seed tooling, recorded in docs/law/unwired-fields-scan.md with a tool rule; ShareGraph.settle is deleted and the harness settles through a production door.

## Evidence

Filled at landing: what ran and where its output is.
