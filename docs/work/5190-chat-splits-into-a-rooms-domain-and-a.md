---
kind: work
status: open
updated: 2026-12-09
priority: P2
challenge: S
scores: 3,2,2,2,3
area: server
blocked: on 5184
plan: package-and-domain-layering
---

# Chat splits into a rooms domain and a room-turns domain

## What

Split `packages/server/src/domain/chat` into rooms (membership, invites, the message and variant store, visibility, `requireParticipant`) and room turns (engine, assembly, memory, compaction, quiet and image generation). Clear the seven blockers in `reports/scout/2026-12-09-chat-rooms-turns-seam.md` first: cut `ChatContext` into a rooms core and a turns extension, move the dry-run previews out of `verbs/read.ts`, give the shared substrate (`regex-tier`, `greeting-regex`, `runtime-variables`, `user-macros`, `stats-delta`) a home below both, keep `contract/memory.ts` types out of rooms contracts, make the shared persistence rooms-owned, move the event ops rooms files use, and give each half its own service and door. Move the verbs that exist only to serve another domain into that domain. Fold chat's part of 5174 into this change.

## Why

Most two-way pairs with chat come from one domain holding both the room substrate features read and the turn that calls the features.

## Done when

Rooms imports nothing from room turns, each half has its own `service.ts` and door, the satellite-only verbs live in their domains, and the chat suites pass.

## Evidence

Filled at landing: what ran and where its output is.
