---
kind: bug
status: doing
updated: 2026-11-28
priority: P2
challenge: B
area: automation
lane: wt/agent-accafe36fae35d04c
plan: unwired-code
---

# Domain-bus trigger facts carry their writer's cascade depth

## What

fact-resolver.ts stamps world-info.updated, asset.created and character.updated at depth 0, so a chat-scoped rule on the domain bus that runs a plugin tool or writes lore or images re-fires on its own write until only maxFiresPerHour and the owner budget stop it.

## Why

The depth cap exists to stop a rule re-triggering itself; the domain bus bypasses it.

## Done when

Each domain event carries automationDepth from its writer, fact-resolver reads it, and an int test shows a domain-bus rule that writes lore stops at the cap.

## Evidence

Filled at landing: what ran and where its output is.
