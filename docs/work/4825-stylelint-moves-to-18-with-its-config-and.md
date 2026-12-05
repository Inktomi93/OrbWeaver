---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 1,1,1,1,2
area: tooling
---

# Stylelint moves to 18 with its config and custom-property plugin

## What

`stylelint` 17.16, `stylelint-config-standard` 40 and `stylelint-value-no-unknown-custom-properties` 6 each have a new major. Move the three together and port the house rules in `stylelint-rules.ts`, `stylelint-browser-support.ts` and `stylelint-custom-properties.ts`.

## Why

Owner ruled the major updates are boarded and land after the model-facts plan closes.

## Done when

The three packages are on their new majors; the house rules load and their planted cases still fail; the stylelint run over the closed CSS paths passes.

## Evidence

Filled at landing: what ran and where its output is.
