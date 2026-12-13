---
kind: bug
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 2,1,1,2,1
area: client
plan: search-behavior
---

# Config search surfaces the filter tokens it cannot read

## What

Config search drops a typo'd filter token such as @shefl:app silently, though the parser's header said such tokens are surfaced.

## Why

A search that silently ignores part of the query answers a different question than the person asked.

## Done when

An unreadable token is shown to the person beside the results, checked in a CT.

## Evidence

Filled at landing: what ran and where its output is.
