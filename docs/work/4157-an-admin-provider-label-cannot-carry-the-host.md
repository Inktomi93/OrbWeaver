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

# An admin provider label cannot carry the host separator

## What

Admin provider labels are free text, so a label can contain CONNECTION_LABEL_SEPARATOR and place a fake host before the real host suffix providerDisplayLabel appends; if a picker item truncates on a narrow screen, the real host can be cut off.

## Why

A lookalike label can still make a user read the wrong host before pasting a key.

## Done when

The admin create and update verbs refuse a label containing the separator, or the picker shows the host in the item's description slot, with a CT showing the spoof refused or told apart on a phone width.

## Evidence

Filled at landing: what ran and where its output is.
