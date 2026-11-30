---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: D
area: chat
---

# The composer's Chat settings shortcut shows in every room with group behavior

## What

The composer's chat-options Chat settings shortcut opens Group behavior only when the host has two characters (`composer-chat-options.tsx:47`), while the section itself shows whenever `resolveGroupBehaviorScope` earns it, so a one-character, two-person room never gets the shortcut to Wait for everyone.

## Why

Two people sharing one character is the room shape wait mode was built for, and its shortcut is missing there.

## Done when

The shortcut shows exactly when the Group behavior section does, through `resolveGroupBehaviorScope`, with a component case for a one-character, two-person room and a solo room.

## Evidence

Filled at landing: what ran and where its output is.
