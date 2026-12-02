---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 2,2,2,1,1
area: server
lane: local-hatch
plan: buddy
---

# The rule tools list only when the argument is omitted, and models fill it anyway

## What

`describe_rule` and `list_rule_presets` return the whole listing only when their optional argument is left out (`packages/server/src/domain/buddy/verbs/expert-tools.ts:81-100` and the preset tool beside it). The local model in the live run passed an argument every time — a field name, a wildcard — so it got a refusal or a single field instead of the catalogue, and its scorecard line read 0/3.

## Why

An optional argument that changes the tool from list to describe is a trap for a model that always fills arguments, and the trap looks like the familiar being bad at its job when it is the tool being fussy about an empty value.

## Done when

An explicit 'all' (or an empty/blank argument) lists exactly as an omitted argument does, and a describe request with a real field still answers that field; a scripted case calls each tool with an omitted, an empty and a wildcard argument and asserts the listing three times.

## Evidence

Filled at landing: what ran and where its output is.
