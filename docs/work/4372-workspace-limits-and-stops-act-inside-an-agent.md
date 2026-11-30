---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: B
area: buddy
plan: buddy
---

# Workspace limits and stops act inside an Agent SDK build

## What

On an Agent SDK connection a familiar build is one host step whose tool loop runs inside the backend for up to the step limit, so the workspace limit, the failed-checks stop, ask_user ending the turn and the per-step standing check never run between its rounds.

## Why

The workspace limit is the runaway guard (D364); on this connection kind it does not hold.

## Done when

An Agent SDK build stops at the workspace limit, at three failed checks and on ask_user, with the standing check per round, or the connection kind is refused for the familiar with the reason; scripted-edge tests cover each.

## Evidence

Filled at landing: what ran and where its output is.
