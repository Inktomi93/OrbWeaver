---
kind: work
status: open
updated: 2026-11-30
priority: P2
challenge: A
area: buddy
plan: buddy
---

# The Den is a layered pixel room themed to the familiar

## What

Grow the Den's single flat pixel scene into a layered room: ordered depth layers (back wall and window sky, mid props and decor, the familiar's floor, foreground) with explicit stacking and per-layer bounds so art never overlaps the familiar or spills its frame. Several Den variants are built from the art the app already owns (Cozy Pixel UI decor, patterns and effects, the pet pack, the cocoon), chosen by the familiar's personality and switchable by the user. Every color follows the active theme, not only the default.

## Why

The owner wants the Den to feel like the familiar's own place: today it is one framed sky with a few props, and most of the purchased pack is unused.

## Done when

Each Den variant renders with ordered layers and bounded slots under every shipped theme and scheme; the variant follows the familiar's personality and the user's choice survives a reload; CTs cover layer order, bounds and the theme switch.

## Evidence

Filled at landing: what ran and where its output is.
