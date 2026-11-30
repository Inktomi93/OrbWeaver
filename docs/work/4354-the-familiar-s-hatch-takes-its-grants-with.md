---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: C
area: buddy
plan: buddy
---

# The familiar's hatch takes its grants with its model

## What

The hatch form chooses grants, but `buddy.hatch` takes no grants, so the client calls `buddy.setGrants` right after a successful hatch. Make `buddy.hatch` take the chosen grants and write them in the same unit as the companion and the model binding, so a hatch never leaves a familiar with no grants.

## Why

Two calls leave a window: if the second fails, the familiar exists with no grants until the user saves again. The form handles it, but one door removes the window.

## Done when

A hatch with grants reads them back through `buddy.grants`; a hatch whose grant write fails leaves no footprint; the client sends one call.

## Evidence

Filled at landing: what ran and where its output is.
