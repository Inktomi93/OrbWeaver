---
kind: work
status: doing
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: word-lists
lane: wt/agent-a8b6611bebe6a71fe
plan: model-facts
---

# A Word list carries a description its library and context pane show

## What

A Word list has a name, entries and an optional source but no description, so the three shipped slop lists explain that they are a set meant to be attached together only through their names. Add a nullable description to `word_lists` (a numbered migration main generates), carry it in the portable file, seed it on the shipped lists, and show it in the library and the list's About tab.

## Why

The UX review's F3 asked for the set explanation in a description; the fix lane put it in the names because the field does not exist (`reports/ux-reviewer/2026-12-11-model-facts-final.md`; deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

Each shipped list shows a description saying it is one of a set of three, a user can write a description on their own lists, and import and restore carry it, proven by a composed-root test and a CT.

## Evidence

Filled at landing: what ran and where its output is.
