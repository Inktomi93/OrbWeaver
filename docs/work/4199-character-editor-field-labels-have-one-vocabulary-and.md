---
kind: work
status: doing
updated: 2026-11-29
priority: P2
challenge: C
area: client
lane: claude-b
plan: unwired-code
---

# Character editor field labels have one vocabulary and the appearance dependsOn rows gate their controls

## What

A second card-field label vocabulary remains outside the macro diagnostics: character-names.ts facet constants, literal labels in character-facet-editor.tsx, member-card-viewer.tsx and marker-copy.ts. Separately, kit appearance rows (backgroundAsset\*, backgroundLibrary, backgroundFit, backgroundBlur) declare AppearanceCarrierRow\.dependsOn and no client control reads it.

## Why

One home per concept; and a declared dependency no control honours lets a user set a background blur with no background.

## Done when

Every character field label reads the one character label table; appearance controls read dependsOn to disable or hide a control whose dependency is unset, with a CT; no literal field label remains in those files.

## Evidence

Filled at landing: what ran and where its output is.
