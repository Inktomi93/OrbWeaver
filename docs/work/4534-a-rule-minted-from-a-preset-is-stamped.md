---
kind: bug
status: doing
updated: 2026-12-02
priority: P1
challenge: A
scores: 1,2,3,2,2
area: server
lane: authoring-fixes
plan: buddy
---

# A rule minted from a preset is stamped user, so the familiar's kill switch skips it

## What

`disableBuddyRules` turns off every enabled rule whose origin is `buddy` (`packages/server/src/domain/automation/persistence/rules.ts:246-254`, the D364 control). A raw rule proposal carries `origin: "buddy"` at the buddy apply (`packages/server/src/entry/compose/buddy-proposal-ops.ts:146`).

A preset proposal mints through `createRuleFromPreset`, whose params carry no origin, so it reaches `createRule` with none and takes the default `user` (`packages/server/src/domain/automation/verbs/create-rule.ts:46`). The rule the familiar made is then invisible to the control that exists to turn the familiar's rules off.

## Why

The kill switch is the user's one lever over what the familiar may do on its own. A rule that survives it is a rule the user believes they turned off, which is worse than one they never had.

## Done when

A rule minted through a preset is stamped with the origin the apply path names (never a default), the buddy apply passes `buddy` and only the buddy apply may, and a case approves a preset proposal and asserts the kill switch turns the minted rules off.

## Evidence

Filled at landing: what ran and where its output is.
