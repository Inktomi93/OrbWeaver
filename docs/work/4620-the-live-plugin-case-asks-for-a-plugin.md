---
kind: bug
status: doing
updated: 2026-12-03
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
lane: round-gate
plan: buddy
---

# The live plugin case asks for a plugin id the manifest pattern refuses

## What

`tests/e2e/live-buddy.spec.ts` asks the model for a plugin id around 50 characters long, while the plugin manifest's id pattern caps at 20. A model that obeys the case writes an id its own manifest refuses, and the build is judged on a case that cannot succeed for a reason that is not the model's.

## Why

A live case's prompt is part of the instrument; an impossible instruction turns a correct model into a red and teaches the reader the wrong thing about the provider.

## Done when

The case asks for an id the manifest accepts and asserts the built plugin's id against the manifest pattern, so a model that writes a valid id can pass.

## Evidence

Filled at landing: what ran and where its output is.
