---
kind: bug
status: doing
updated: 2026-12-01
priority: P2
challenge: A
scores: 2,2,1,2,2
area: client
lane: den-copy-and-rows
plan: buddy
---

# The hatch payoff shows skeleton bars where the familiar's portrait belongs

## What

Right after a hatch, the details pane's Familiar tab draws generic line skeletons (four bars, then six: `packages/client/src/features/buddy/components/den-context-tabs.tsx:39,48`) standing in for a 256px portrait band, so the moment the familiar appears it is not on screen (frame `main-2128166-2026-12-01T19-57-02-689Z`). Related to 4447 (the pane sitting in skeletons with no name). Rule 7 of `UI-Architecture-and-Layout.md:311`: a loading form names what it is loading and matches its shape.

## Why

Hatching is the one moment the app asks a person to care about the pet; showing nothing at that moment is the payoff of the whole flow going missing.

## Done when

The hatch payoff shows the familiar's own portrait (or its cocoon) within the app-ready budget, the pane never substitutes a generic bar stack for a portrait band, and a CT after a hatch asserts an image, not `role=img` placeholders.

## Evidence

Filled at landing: what ran and where its output is.
