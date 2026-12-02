---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 2,2,1,2,1
area: client
lane: client-p3
plan: buddy
---

# SettingRow renders its full row outside a settings teach scope

## What

Let `SettingRow` render its label and control from a catalog leaf outside a config group's teach scope, so surfaces like the buddy Den use the house row.

## Why

`SettingRow` renders only its control when no teach scope is above it, so the Den lays out its two bound fields in a plain stack instead of the house row.

## Done when

The Den's sleep row uses `SettingRow` with its catalog label and teaching copy, with a CT, and settings panes render unchanged.

## Evidence

Filled at landing: what ran and where its output is.
