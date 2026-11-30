---
kind: bug
status: open
updated: 2026-11-30
priority: P3
challenge: D
area: notifications
---

# Muting invites never hides an invite the user can still accept

## What

Turning the invite notification kind off drops invite rows from the inbox (`domain/notifications/substrate/muted.ts`), and the inbox row is the only in-app way to accept a handle invite (`notification-inbox-row.tsx:218`), so a muted user never sees an invite until they unmute.

## Why

Mute should silence the alert, not remove the only door to an action someone is waiting on.

## Done when

An invite the user can act on stays reachable while invites are muted, by exempting it from the inbox filter or by an accept path elsewhere, with a case for a muted user accepting.

## Evidence

Filled at landing: what ran and where its output is.
