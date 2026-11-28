---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: client
lane: wt/agent-aa749038c9b598503
plan: unwired-code
---

# Stamps read one way across presets, regex scripts, Looks and the RPG takeover

## What

From the unwired surfaces UX review: preset rows (preset-row-view\.ts:34) and regex script rows (regex-script-labels.ts:143,152) bypass stampWhen and print 'edited now' or 'edited 7w'; the stamp lead word is capitalized on some surfaces and not others; the RPG takeover stamp sits 7px off its column; Looks grid rows change height with the stamp.

## Why

The same fact reads three ways across the library, which the stamp rule exists to prevent.

## Done when

Every past-instant stamp goes through stampWhen with one lead-word case, the RPG stamp aligns to its column, and Looks rows keep one height, each with a rendered check.

## Evidence

Filled at landing: what ran and where its output is.
