---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: B
area: imagery
lane: wt/agent-acaa96cd71f7f73a0
plan: unwired-code
---

# A room member's picture request names a subject character

## What

chat.generateImage's wire (generatePictureRequestSchema) and chat's GeneratePictureOp carry no subjectCharacterId or useAvatarReference, so a member cannot ask for a picture of a seated host character and the reuse and avatar gates never see a room subject.

## Why

Members picture the room's cast; owner ruling: a host room switch, 'Let members make pictures of my characters', default on, refuses clearly when off.

## Done when

The client picture flow sends a subject and the avatar choice; imagery resolves a member's room run-as through ctx.resolveRoomRunAs and resolveRunAs is deleted, so the reuse gate, the avatar gate and its byte read (now off p.caller), the caption (caption-avatar.ts) and extractQuiet's char name act as the host only for a seated subject; the reuse lookup (queries.ts) is scoped to imageryGenerations.chatId for a non-host caller; a `ChatMetadata` key beside the sibling per-room switches (`hostDisplayScripts`, `charactersCanReact`, `memberPersonaLore`), a host setter and the client toggle hold the switch; two-user int tests through the tRPC door and a CT cover seated, unseated, switch off and forged subject; a security-builder reviews resolveRoomRunAs as the one seat check.

## Evidence

Filled at landing: what ran and where its output is.
