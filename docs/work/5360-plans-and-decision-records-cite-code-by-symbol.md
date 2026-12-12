---
kind: tooling
status: open
updated: 2026-12-12
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: checked-law
---

# Plans and decision records cite code by symbol, and tooling reads markdown structurally

## What

5311's line-number refusal in `tests/tooling/doc/comment-path-citations.repo.int.test.ts` covers code comments, `docs/law`, `.claude/rules` and `docs/work`, but not `docs/plans/**` (about 128 `path:line` cites, for example `docs/plans/google-continuation-token/design.md` and `docs/plans/chat-html-and-presets/design.md`) or `docs/adr/**`. Extend the refusal to both and repoint every cite to a symbol in its file. Separately, inventory every tool or test that reads a markdown or source file by text position or a regex over its prose (the snap `RETIRED_SECTION_HEAL` regex was one, fixed in c2b0619ffa; law-directory and doc-index readers are candidates) and move each to a structural read: a markdown AST heading or table read, or the TS 7.1 checker for source.

## Why

A cite that names a line goes stale on any edit above it, and a regex over prose breaks silently on a rewording; both rot without a red.

## Done when

The cite test refuses a line cite in `docs/plans` and `docs/adr` with every existing cite repointed; every markdown or source text reader is listed with its fix or its reason, and each changed reader has a case that fails when its target is reshaped.

## Evidence

Filled at landing: what ran and where its output is.
