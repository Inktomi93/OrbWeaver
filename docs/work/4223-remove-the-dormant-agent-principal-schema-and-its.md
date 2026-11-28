---
kind: work
status: blocked
updated: 2026-11-28
priority: P2
challenge: A
area: identity
blocked: owner
plan: unwired-code
---

# Remove the dormant agent-principal schema and its kind guards together

## What

users.kind, users.ownerUserId, the owner index, the kind, agent-shape and human-shape checks (packages/db/src/schema/users.ts) and the agent case of chat_participants_kind_shape (packages/db/src/schema/chat.ts) back D60's unbuilt agent principal; the sessions users.kind filter, plugin-recipients and listUsers guard on them.

## Why

The guards must stay while the column can hold an agent; dropping one without the other opens a door or leaves dead schema. The buddy plan designs its own principal.

## Done when

One schema change and a main-generated migration with a users-table rebuild drop the columns, index and checks and every kind guard; a server test shows session validation still refuses a disabled user; reviewed by security-builder; D60 amended.

## Evidence

Filled at landing: what ran and where its output is.
