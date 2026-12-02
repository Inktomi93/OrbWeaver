---
kind: bug
status: doing
updated: 2026-12-02
priority: P1
challenge: S
scores: 2,2,3,2,3
area: server
lane: turn-shape
plan: buddy
---

# The tool-result clip overrides the workbench's verbatim exemption for a /work read

## What

4490 clips every stored tool result at 8,192 chars (`domain/buddy/contract/loop.ts:149`, applied at `verbs/loop.ts:289` and `verbs/chat.ts:70`). The workbench's own adaptation of chisle has an exemption the clip does not know about: when the script read a `/work` file or a build log, the model is handed that output UNCOMPRESSED (`packages/workbench/src/run.ts:264-271`, `readWork || seen.ranLogs`; `bash-child.ts:54`), because an `edit`'s `oldText` must occur verbatim. So a large `cat /work/main.ts` now reaches the model as a head plus a `[clipped: …]` note, and an `edit` whose `oldText` sits past the cut cannot match — the model is shown a file and told it does not contain what it just read, silently. Fix: thread the workbench's verbatim fact onto the tool entry and exempt it from the clip; ordinary command output keeps the clip, and a verbatim result too large for the window is an honest refusal or a range read, never a head. Keep 4491's overflow recovery as the pressure valve for the exempted case.

## Why

Two compressors now act on the same text with different rules, and the one that wins is the one that does not know why the exemption existed — which turns a fix for `contextOver` into silent bad edits.

## Done when

A tool entry carries whether its output was verbatim; the clip skips those; a test reads a large /work file and asserts the model's copy is the whole text (or an explicit refusal), while an ordinary 9,000-line command is still clipped with its note; the interaction is stated in the workbench header and the loop's.

## Evidence

Filled at landing: what ran and where its output is.
