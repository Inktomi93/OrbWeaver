---
kind: bug
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,2,2,1
area: client
lane: client-teacher
plan: buddy
---

# The Den's SettingRow teacher opens the Den's panel, not the setting's teacher

## What

4319 mounted the buddy/sleep teach scope so `SettingRow` draws its teacher door, but the row's `i` opens the active section's context panel (the Den's) rather than the Settings pane that teaches the setting. Found by the client lane that landed 4319.

## Why

A teacher that opens the wrong pane is worse than no teacher: the person follows it and lands somewhere the setting is not, in a surface they must then leave.

## Done when

The row's teacher opens the pane its setting lives in (through the existing place/link seam), or the row draws no teacher door where it cannot; a case asserts the destination for one Den setting.

## Evidence

Filled at landing: what ran and where its output is.
