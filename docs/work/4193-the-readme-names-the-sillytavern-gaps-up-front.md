---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: docs
lane: claude-b
---

# The README names the SillyTavern gaps up front and leaves contributor material to CONTRIBUTING

## What

README.md:211-339 (Work on the code through Checking for updates) is contributor and release-maintainer material: the core bets, the layering, worktrees, release-please, the identity block and the GHCR steps. The gaps that stop many SillyTavern users (text completion, STscript, Quick Replies, extensions and the advanced World Info activation fields) are listed in the wiki at Coming-from-SillyTavern.md:133-140; the README links that list from its alpha line (README.md:22-23) and states the text-completion gap only after the feature list (README.md:110).

## Why

The README is the user's front door: a reader who hits a missing feature after installing feels misled, and contributor detail buries the run steps.

## Done when

The README ends at Author a plugin with a pointer to CONTRIBUTING.md; the moved sections live in CONTRIBUTING.md and read true against the code they cite; the README intro names the gaps in one sentence and links the full list; pnpm format:docs reports no change.

## Evidence

Filled at landing: what ran and where its output is.
