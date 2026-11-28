---
kind: work
status: open
updated: 2026-11-28
priority: P2
challenge: A
area: identity
plan: buddy
---

# The buddy is a D60 agent principal built on the existing agent schema

## What

D60's agent principal is half in the schema: users.kind, users.ownerUserId, the owner index and the kind and shape checks (packages/db/src/schema/users.ts), the agent case of chat_participants_kind_shape (packages/db/src/schema/chat.ts), and the kind guards in sessions, plugin-recipients and listUsers. Nothing mints an agent today.

## Why

Owner ruling: the buddy is a D60 agent principal owned by its user, so this schema is its foundation, not dead code.

## Done when

The buddy plan's principal section builds on this schema: an agent user row owned by its human with its own grant set; D60 is amended to the buddy's rules (owner-only, opt-in, user-approved grants, no sign-in of its own); the session guard keeps refusing agent rows at sign-in; reviewed by security-builder.

## Evidence

Filled at landing: what ran and where its output is.
