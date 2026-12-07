---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: model-facts
---

# Anthropic wire leftovers: list paging, unmeasured thinking defaults and system rows

## What

Follow the Anthropic model list's `has_more`/`after_id` pages. Check the Opus 4.7 and 4.8 thinking default against the list's `adaptive` and `disabled` types. Probe Mythos 5.2 forced tool choice once a key can reach it. Re-measure the Haiku 5.5 tail system row at a larger sample. Measure `clearAt` and the OpenRouter system rows for Haiku 5.5 and Fable 5.2. Rule on whether a dated price step carries `fast` and `regionMultipliers`.

## Why

Drafts from the Anthropic facts lane: each is an unverified or unfollowed fact that is harmless today (one list page, no Claude price step) but wrong the day it changes.

## Done when

Each point is built, measured with a Probe row in `docs/law/anthropic-api-surface.md`, or closed with a reason.

## Evidence

Filled at landing: what ran and where its output is.
