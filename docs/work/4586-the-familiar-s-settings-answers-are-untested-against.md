---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: settings-help
plan: buddy
---

# The familiar's settings answers are untested against the catalog for real questions

## What

4546 proves one settings *change* end to end. Nothing tests the informational half — the questions a person actually asks: what appearance settings exist, help me make a theme, explain glass and plate, what is the difference between the chat styles, how do I add a connection.

The catalog is the only truthful source (`CONFIG_CATALOG`, its labels, keys, option labels and keywords — 'glass' is a keyword of the `appearance.effects.frosted-glass` leaf; 'plate' is a UI ground, not a setting at all), and nothing checks that an answer's vocabulary comes from it.

## Why

An answer that invents a setting name, or presents an internal word as a knob, is the quiet failure of the helping seam: the person looks for it, does not find it, and stops trusting the familiar. A host fact can judge this — the tool calls and the catalog's own words — the same way the live suite judges a change.

## Done when

A live case set asks those questions and judges each answer on host facts: the right tool was called, every setting key or label it names exists in the catalog, and a word that is not a setting ('plate') is not presented as one; one case per question, per model, with the failures classified.

## Evidence

Filled at landing: what ran and where its output is.
