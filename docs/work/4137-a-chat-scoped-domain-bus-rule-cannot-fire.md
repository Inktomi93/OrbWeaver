---
kind: bug
status: doing
updated: 2026-11-28
priority: P2
challenge: S
area: security
lane: wt/agent-a0dbf9700c05265e5
plan: authorization-and-visibility
---

# A chat-scoped domain-bus rule cannot fire on another user's edits

## What

The ownsFactSubject gate runs only when the rule's chatId is null (dispatch.ts:415), nothing refuses a chat-scoped domain-bus rule (validate.ts:207), and loadEnabledDomainRules has no owner filter, so user A's chat-scoped world-info.updated or character.updated rule appears to fire on user B's edits with B's ids in a fact A's templates can render. Unproven lead from the 4128 security review.

## Why

A cross-tenant trigger leaks another user's activity and ids into a room.

## Done when

A two-user int test shows A's chat-scoped domain rule does not fire on B's edit (red first if the hole is real), and the gate applies ownsFactSubject to every domain-bus rule or refuses domain triggers on chat-scoped rules; security-builder owns it.

## Evidence

Filled at landing: what ran and where its output is.
