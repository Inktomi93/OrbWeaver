---
kind: bug
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: connection
lane: wt/agent-a6c6a4d16f054ff84
plan: unwired-code
---

# Removing an admin provider row refreshes other users' pickers

## What

Removing an admin provider row sends no connectionsChanged event, so other signed-in users' model pickers keep offering the removed provider until they reload.

## Why

A user can pick a provider that no longer exists and only learn it on send.

## Done when

Remove emits the event other users' pickers already follow, and a two-user test shows a second user's picker drops the row without a reload.

## Evidence

Filled at landing: what ran and where its output is.
