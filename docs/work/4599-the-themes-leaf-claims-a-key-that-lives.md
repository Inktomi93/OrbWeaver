---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: contracts
lane: catalog-roundcap
plan: buddy
---

# The Themes leaf claims a key that lives in another section, so explain_setting refuses it

## What

`packages/contracts/src/settings-catalog/appearance.ts` (the `looks` subcategory's `shipped-looks` leaf) carries `key: selectedThemeId`, but that setting lives in the `theme` section. `explain_setting({ section: "appearance", key: "selectedThemeId" })` is refused, measured across three hosted runs and one local call in the live settings suite — which is why 'help me make a theme' has no door to stand on.

## Why

The catalog is the one source the familiar explains from; a leaf that names a key another section owns makes the theme setting unanswerable, and the model then improvises a route instead of naming the real one.

## Done when

The leaf names the key it actually owns (or the theme setting is where the leaf says it is), `explain_setting` answers for the theme setting from the appearance pane, and a contract case asserts every leaf's key belongs to its own section.

## Evidence

Filled at landing: what ran and where its output is.
