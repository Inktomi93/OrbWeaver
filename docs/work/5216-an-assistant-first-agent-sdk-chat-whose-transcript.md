---
kind: bug
status: open
updated: 2026-12-10
priority: P3
challenge: D
scores: 0,1,1,0,0
area: inference
plan: model-facts
---

# An assistant-first agent-sdk chat whose transcript diverges entirely is reseeded in place, not forked

## What

The agent-sdk session cache decides between forking a new lineage and reseeding the recorded one in place by counting the leading runs a stored transcript shares with the new seed. A chat that opens with the character's greeting gets a session-only user stub prepended on both sides, so the stub alone always counts as a shared run. Every fully diverged assistant-first chat is therefore treated as a branch and forked, which mints a new lineage and a new session row where an in-place rewrite was meant. The stub must not count toward the shared prefix, and a user-first chat must keep its current behaviour.

## Why

The fork-or-reseed rule never reaches its cheaper branch for chats that open with a greeting, which is most roleplay chats, so the store and the session rows grow a lineage per window slide.

## Done when

A unit test over the frames module shows two assistant-first transcripts that share nothing past the stub reading as not a branch, and a session-cache case on such a chat ends reseeded under the recorded id. Both are red against the current tree. A user-first branch still forks, and a swipe-back still re-adopts its lineage.

## Evidence

Filled at landing: what ran and where its output is.
