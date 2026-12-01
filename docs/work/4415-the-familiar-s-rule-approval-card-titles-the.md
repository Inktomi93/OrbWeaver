---
kind: bug
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 1,1,1,2,1
area: buddy
plan: buddy
---

# The familiar's rule approval card titles the rule by what it does, not by the name the familiar wrote

## What

The rule approval card now renders trigger, scope and actions from the rule itself, but its title is still the rule name, which the familiar writes. A familiar can title a rule "Friendly greeting" over an action that spends model calls.

## Why

The card's most prominent line stays model-authored on the one screen meant to show what a change actually does.

## Done when

The card's title derives from the rule's trigger and actions, and the familiar's name shows only under its own attributed label, with a case where a misleading name is not the title.

## Evidence

Filled at landing: what ran and where its output is.
