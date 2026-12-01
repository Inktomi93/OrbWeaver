---
kind: bug
status: open
updated: 2026-12-01
priority: P2
challenge: A
scores: 1,3,1,3,2
area: chat
plan: test-foundation
---

# platform-chat-arrival passes on WebKit

## What

tests/client/.../platform-chat-arrival.suite.ct.tsx fails three cases on WebKit in a worktree that holds neither the depth nor the provider branch, so the failure looks inherited from main.

## Why

A platform suite that fails on one supported engine hides real WebKit regressions in chat arrival.

## Done when

A main baseline names the failing cases and their cause, and the suite passes on WebKit and Chromium.

## Evidence

Filled at landing: what ran and where its output is.
