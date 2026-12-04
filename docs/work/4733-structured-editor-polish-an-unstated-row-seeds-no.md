---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: D
scores: 0,0,0,1,0
area: client
plan: model-facts
---

# Structured editor polish: an unstated row seeds no, and the labels read unevenly

## What

An unstated row's editor opens with the empty set selected and Save enabled, so a no-op save is offered (`connection-fact-model.ts`). The carrier label asked for in the prompt is a clause among noun labels, and the list order is the reverse of the label order (`credentials-names.ts`). The select hint says what you type here. Review: `reports/ux-reviewer/2026-12-04-model-facts-structured-editor.md` F2 and F4.

## Why

Small copy and state slips on a settings row the owner edits.

## Done when

An unstated row opens with no answer chosen and Save disabled until a change, the labels are parallel nouns in one order, and the hint names choosing.

## Evidence

Filled at landing: what ran and where its output is.
