---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# move-module-files repoints every cite of a moved file, not only imports and whole-path comment cites

## What

Extend `tooling/src/codemods/move-module-files` so a planned move also repoints a partial path cite in a comment, a bare basename cite when the move renames the file, a string-literal repo path in a test or source file, and a path cite in a tracked Markdown file (law, ADR, plan, skill, rule), with a fixture for each form.

## Why

On the 106-file unwired reorganization the codemod rewrote every import and every rooted or relative comment cite, but left stale partial, basename, string-literal and Markdown cites that the cite test and a hand sweep found and a script fixed.

## Done when

A fixture per form passes `codemod jssg test`, and rerunning the reorganization's plan over its parent commit leaves the cite test at zero with no hand edits.

## Evidence

Filled at landing: what ran and where its output is.
