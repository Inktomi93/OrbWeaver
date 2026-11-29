---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: D
area: notifications
lane: wt/agent-a475cc31a5b2a225e
plan: unwired-code
---

# Notification delivery groups drop the id and label the subcategory already carries

## What

Remove `DeliveryGroup.id` and `DeliveryGroup.label` from `packages/client/src/features/notifications/lib/notification-delivery-model.ts`, which production never reads because `subcategory` carries both, and point the one test that reads `group.id` at `sectionId`.

## Why

The unwired graph reports both as unread fields; a second copy of the subcategory id and label can drift from it.

## Done when

Neither member exists, the notifications pane CT and the delivery model tests pass, and the graph reports neither row.

## Evidence

Filled at landing: what ran and where its output is.
