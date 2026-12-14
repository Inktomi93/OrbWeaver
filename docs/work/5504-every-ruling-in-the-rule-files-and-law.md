---
kind: tooling
status: open
updated: 2026-12-14
priority: P3
challenge: C
scores: 2,1,0,1,1
area: tooling
---

# Every ruling in the rule files and law docs is checked against a named checker

## What

The ESLint audit's law pass covered only part of the law (deja:97933d8c-900f-4f62-977c-25fff656bf66; `reports/scout/2026-12-14-eslint-c-d.md`). It did not read the rule files `browser-tests`, `node-tests`, `plugins`, `import`, `embeddings`, `chat`, `connection`, `character`, `rpg`, `discovery`, `instruments`, `tooling`, `default-content` and `hooks` under `.claude/rules/`, nor the Spine, Tier and UI law docs beyond sections of Core-0 and Tier-3b. Read each in full, and for every must or never ruling name the checker that holds it, or file it for 5497's kind of fix.

## Why

A ruling with no checker holds only while each author remembers it, and the unread files were never compared with the checkers.

## Done when

A report lists every must or never ruling in the named files with its checker or its new item, and each new item is on the board.

## Evidence

Filled at landing: what ran and where its output is.
