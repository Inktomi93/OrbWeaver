---
kind: work
status: doing
updated: 2026-11-30
priority: P2
challenge: B
area: buddy
lane: wt/agent-aa873acd592d7c633
plan: buddy
---

# The familiar's chat follows the user's chat style

## What

The Den's chat with the familiar renders `MessageBubble` rows only, while chat rooms map the user's chosen chat style (flat, bubble, document and the rest) through chat's message-row layer. Promote the style-independent part of that row layer into `@orb/ui` so both surfaces use one mapping.

## Why

The owner's chat-style choice should hold wherever a conversation is shown, and a second hand-picked skin drifts from the Moonlit parity work.

## Done when

With each chat style selected, the familiar's chat rows render in that style through the shared layer, chat rooms are unchanged, and a component test covers every style for both surfaces.

## Evidence

Filled at landing: what ran and where its output is.
