---
kind: bug
status: open
updated: 2026-11-30
priority: P3
challenge: D
area: buddy
plan: buddy
---

# A familiar's pet sheet is decoded and its restored reaction lines are scrubbed

## What

A pet sheet is checked only by its image header (`substrate/pet-sheet.ts:18-25` uses `sniffImageBytes`), and backup restore inserts reaction lines without the `soulLine` scrub fresh lines get (`persistence/portability.ts:71-72`).

## Why

A corrupt-bodied sheet renders broken, and a crafted backup shows unscrubbed text in the owner's Den, unlike every other familiar line.

## Done when

A sheet whose body does not decode is refused by name, and restored reaction lines pass the same scrub as written ones, each with a red-first case.

## Evidence

Filled at landing: what ran and where its output is.
