---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: C
area: plugins
plan: buddy
---

# Sandbox engine review follow-ups: regex matcher edges, rejection count, license pin, cascade list and the ADR notes

## What

From the familiar security review: the linear matcher reads `[\c1]` wrong, accepts duplicate group names and recurses without a depth cap (`packages/kit/src/cel/linear-match.ts`); the rejection tracker reports false unreported rejections past 256 (`rejection-tracker.ts:92-95`); the QuickJS build fetches its license file without a hash (`scripts/build-quickjs-wasm.sh:59`); patch 0001 lets a host-made ArrayBuffer grow past the guest limit; `TRIGGERS_WITHOUT_CASCADE_DEPTH` has no proof; D363 needs notes on ArrayBuffer memory, deserializing frames from an escaped child and the forced kill.

## Why

Each is a small correctness or proof gap at the sandbox boundary.

## Done when

Each matcher edge has a case, the tracker counts only real unreported rejections, the license download is hash-checked, the patch cannot grow a buffer past the limit, the cascade list is proved by a test, and D363 records the three notes.

## Evidence

Filled at landing: what ran and where its output is.
