---
kind: bug
status: open
updated: 2026-12-03
priority: P3
challenge: A
scores: 2,2,2,2,1
area: server
plan: buddy
---

# A weak model guesses rule-preset refs instead of listing them, so the rule task flakes

## What

On the live rule case the familiar called `list_rule_presets` with two invented refs (`scene-quick-replies`, then `quick-replies`), was refused each time with a message that already says to call the tool with no `presetRef`, and never wrote a draft. The same task looped the catalogue for two minutes earlier in the day. Host facts were fine; the model was the failure.

## Why

The rule task is one of the three helping tasks the familiar stands on, and a model that cannot find the presets it is allowed to use makes it fail intermittently for a reason that is fixable in the tool's description or data rather than in the model.

## Done when

The rule-preset tool states the refs it offers (or its description names how to list them first), a weak model reaches a valid preset without guessing, and the live rule case passes on flash-next repeatedly rather than intermittently.

## Evidence

Filled at landing: what ran and where its output is.
