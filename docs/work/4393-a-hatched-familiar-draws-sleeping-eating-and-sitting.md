---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: S
scores: 3,2,2,3,2
area: buddy
lane: hatch-poses
plan: buddy
---

# A hatched familiar draws sleeping, eating and sitting rows in the Cozy pets' pixel style

## What

The hatch pipeline draws the nine-row codex-pet sheet (`BUDDY_OWN_SHEET_ROWS`), so a hatched familiar plays idle when it sleeps or eats and the waiting row when it sits (`BUDDY_OWN_SHEET_POSES`). Add sleeping, eating and sitting rows, and steer the drawing so a hatched familiar matches the bundled Cozy Pixel pets' pixel look.

## Why

Food, sleep and the perch are pet features the familiar shows; a drawn familiar that only stands, or that looks unlike the bundled pets, reads flat beside them.

## Done when

A hatch run draws the added rows, the own-sheet grid and its size check cover them, the Den plays each pose from its own row, and a live hatch on an image model yields a sheet in the Cozy pixel style shown in the lane report.

## Evidence

Filled at landing: what ran and where its output is.
