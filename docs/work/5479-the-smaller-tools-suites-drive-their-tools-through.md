---
kind: tooling
status: doing
updated: 2026-12-14
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: test-foundation
---

# The smaller tools' suites drive their tools through each index

## What

At d175e26040: motion-audit 10 depcruise:tools edges / 1 knip:tools row, generated-files 9 / 1, ui-facts 8 / 0, doc 5 / 2, cache-check 5 / 0, cpu-profile 3 / 4, seed 2 / 0, dev 2 / 1, plugin-author-showcase 1 / 0, bug-reports 1 / 0, browser-support 0 / 3, mutation-arid 0 / 2, mutation-checker 0 / 1.

## Why

Spine-Testing §9 tooling scope (5469).

## Done when

depcruise:tools and knip:tools report nothing for these tools; their suites pass.

## Evidence

Filled at landing: what ran and where its output is.
