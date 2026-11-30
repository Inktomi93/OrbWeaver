---
kind: bug
status: open
updated: 2026-11-30
priority: P3
challenge: C
area: buddy
plan: buddy
---

# The familiar's compaction trigger and context meter count what a step sends

## What

The build loop's compaction trigger and the `buddy.context` meter read the history fill without the fixed prefix (system prompt, voice and tool definitions) that every step sends, while the size check counts it, so the meter shows room the next step does not have and compaction can start late.

## Why

A familiar on a small local model hits the size refusal before compaction runs, and the meter misleads the user about how full the context is.

## Done when

The meter and the trigger read the same sending estimate the size check uses, without making a lone first message compact; a red-first loop case at the boundary covers both.

## Evidence

Filled at landing: what ran and where its output is.
