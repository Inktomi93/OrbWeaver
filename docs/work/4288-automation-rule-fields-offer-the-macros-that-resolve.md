---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 2,2,1,0,0
area: automation
plan: unwired-code
---

# Automation rule fields offer the macros that resolve there

## What

Decide which macros resolve in an automation rule's fields on the server, then make the rule editor's macro picker offer exactly those.

## Why

Split from 1973: rule fields offer no macros today, which under-offers builtins, and the server's resolution set for automation is not stated anywhere.

## Done when

The server's automation macro set is one importable list, the rule editor offers that list, and tests cover a builtin that resolves and one that does not.

## Evidence

Filled at landing: what ran and where its output is.
