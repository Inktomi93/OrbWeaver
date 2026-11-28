---
kind: work
status: doing
updated: 2026-11-28
priority: P2
challenge: B
area: notifications
lane: wt/agent-a1db9f34266c54a48
---

# Users choose how each notification kind reaches them

## What

The notifications domain records, lists, dismisses and replays notifications but has no per-user preference per kind: every kind in NOTIFICATION_TYPES (packages/contracts/src/notifications/index.ts) reaches the user the same way.

## Why

Owner ruling: people keep control over what shows up; new kinds such as the buddy's must not push themselves at a user who did not ask for them.

## Done when

Each user sets, per notification kind, whether it toasts, lands in the inbox only, or is muted; the preference lives in the notifications domain as a settings-tier value with a default per kind; record honors it at delivery; a muted kind raises no toast and no unread badge; tests cover each mode through the production door.

## Evidence

Filled at landing: what ran and where its output is.
