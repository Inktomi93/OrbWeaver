---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,0,1,1
area: client
plan: model-facts
---

# Advanced fact rows keep the default task's sources when the explain picker switches task

## What

The connection editor's Advanced rows read their source from the explanation for the task the explain block opens on. When the user switches the explain block's task picker, the block re-explains but the rows do not, so the two can name different sources. Drive both from the picked task. Source: lane report `reports/lanes/2026-12-04-structured-output-editor-4731-4733.md`.

## Why

The rows were just made to agree with the block; a picker switch breaks that agreement again.

## Done when

A CT switches the explain task and every explained Advanced row names the same source as the block for the picked task.

## Evidence

Filled at landing: what ran and where its output is.
