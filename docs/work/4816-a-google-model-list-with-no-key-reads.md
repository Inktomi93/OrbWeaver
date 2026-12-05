---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# A Google model list with no key reads unchecked, not unreachable

## What

The Google model list refuses a missing key as `invalid`, which the probe now maps to `unreachable`. A list read with no key at all never judged a key, so its health is `unchecked`. Source: `reports/lanes/2026-12-05-inference-sdk-binding-and-twins.md`.

## Why

Unreachable tells the user the provider is down when they only have not entered a key.

## Done when

A keyless Google list read reports `unchecked`, with a case beside the probe's existing ones.

## Evidence

Filled at landing: what ran and where its output is.
