---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,0
area: client
lane: den-polish
plan: buddy
---

# The role-preset picker is copied in two components

## What

`DenPreset` (`packages/client/src/features/buddy/components/den-preset.tsx:29-58`) and `UtilityPresetSelect` (`packages/client/src/features/credentials/components/utility-preset-select.tsx:20-41`) each carry their own `selectedValueOf` and `choiceOf`: the same three-state choice (defaults, same-as-chat, a preset id), the same TypeID narrowing, the same fallback for a deleted or foreign preset. Only the default's name and the stored field differ.

One concept on one contract type (`RolePresetChoice`), in two homes — the second copy the repo treats as a defect.

## Why

Two copies of the narrowing mean a future member of `ROLE_PRESET_CHOICE_KINDS` gets handled in one picker and silently mis-read in the other, and the fallback sentence a user reads can drift between two screens that mean the same thing.

## Done when

One composite owns the three-state choice and its narrowing, both call sites compose it (through `#components`), and a case proves the shared picker writes the same stored value from either surface, including a deleted preset's fallback.

## Evidence

Filled at landing: what ran and where its output is.
