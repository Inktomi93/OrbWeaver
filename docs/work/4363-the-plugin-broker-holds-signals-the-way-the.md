---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: C
area: plugins
plan: buddy
---

# The plugin broker holds signals the way the familiar's bash child does

## What

The familiar's bash and check children run a preload that removes the signal and debug routes before any untrusted code. The plugin broker has none, so code that escaped a broker guest could still signal same-user processes.

## Why

The same residual the familiar's child closed stays open on the plugin side.

## Done when

The broker's launch runs an equivalent preload and the escape tests prove each route fails there, or the residual is recorded as accepted in the container deployment law with its reason.

## Evidence

Filled at landing: what ran and where its output is.
