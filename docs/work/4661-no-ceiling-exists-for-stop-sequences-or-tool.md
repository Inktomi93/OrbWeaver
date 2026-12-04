---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,2,1,2,1
area: inference
plan: model-facts
---

# No ceiling exists for stop sequences or tool count, so a preset's list arrives as a provider error

## What

The capability states stop sequences as a boolean and carries no tool-count ceiling; a preset can send any number of either, and the vendor answers a 400 after the request was paid for and sent. The shapes catalogue records both absences.

## Why

Every other limit is a stated ceiling with a named refusal before send. These two are the ones a user can exceed by editing a preset, and the failure reads as a provider fault rather than a limit.

## Done when

The capability states the maximum stop sequences and tool definitions a route accepts, the preset surface refuses or trims past it with a named warning, and a case sends one past each ceiling without reaching the provider.

## Evidence

Filled at landing: what ran and where its output is.
