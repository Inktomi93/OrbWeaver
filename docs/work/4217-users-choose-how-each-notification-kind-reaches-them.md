---
kind: work
status: doing
updated: 2026-11-29
priority: P2
challenge: B
area: notifications
lane: wt/agent-a1db9f34266c54a48
---

# Users choose how each notification kind reaches them

## What

The notifications domain records, lists, dismisses and replays notifications but has no per-user preference per kind: every kind in NOTIFICATION_TYPES (packages/contracts/src/notifications/index.ts) reaches the user the same way.

## Why

Every notification kind reached the user the same way. Owner ruling: users choose per kind between pop-up with inbox, inbox only, or off. Chat invites, handoff offers and automation notices default to pop-up, because someone or something waits on the recipient. Every other kind defaults to inbox only.

## Done when

Each user sets, per notification kind, whether it toasts, lands in the inbox only, or is muted; the preference lives in the notifications domain as a settings-tier value with a default per kind; record honors it at delivery; a muted kind raises no toast and no unread badge; tests cover each mode through the production door.

## Evidence

Filled at landing: what ran and where its output is.
