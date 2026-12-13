---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 1,2,2,1,1
area: inference
plan: major-dep-upgrades
---

# The agent SDK patch is re-derived on the current 0.3 release

## What

The `@anthropic-ai/claude-agent-sdk` catalog pin stays on 0.3.306 because its patch makes token edits in the minified `cli.js` bundle on the credential and diagnostic seam, and 0.3.346 re-minifies that bundle so no hunk applies. Re-derive each edit on the newest 0.3 release by meaning, not by rebase, and move the pin.

## Why

The pin falls further behind each release, and a stale credential-seam patch is the riskiest kind to port late.

## Done when

The patch is re-derived on the newest 0.3 release, the catalog moves to it, and the agent SDK inference suites and the credential scrub tests pass on it.

## Evidence

Filled at landing: what ran and where its output is.
