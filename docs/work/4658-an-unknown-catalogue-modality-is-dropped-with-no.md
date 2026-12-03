---
kind: work
status: open
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
plan: model-facts
---

# An unknown catalogue modality is dropped with no surface

## What

The catalogue reader maps a row's modalities through the closed tuple; a value it does not know is dropped silently, so a model that newly states `audio` or a vendor spelling reads as if it stated less. The per-row decoder reports an unreadable row, and the modality drop reports nothing.

## Why

A dropped modality is a capability the app will refuse to send with no explanation, and the vendor did state it. The row decoder already has the warn sink; the mapping does not use it.

## Done when

An unknown modality is reported on the same catalogue warn sink the skipped rows use, with the row's id and the word, and the rest of the row's modalities still apply; a case feeds a row with one unknown member.

## Evidence

Filled at landing: what ran and where its output is.
