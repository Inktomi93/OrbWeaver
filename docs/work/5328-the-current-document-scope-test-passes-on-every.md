---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,0
area: tests
---

# The current-document scope test passes on every run

## What

`tests/server/domain/search/verbs/current-document-scope.int.test.ts` times out at its poll in the scope case on main's source: three of three runs failed on the base commit. Find the cause and fix it; never raise the timeout. Source: `reports/lanes/2026-12-11-ip12-inference-p2s.md` draft 4.

## Why

A test that fails on main hides real reds in every merge floor that runs it.

## Done when

The case passes three sequential runs on main, with the cause named in the commit.

## Evidence

Filled at landing: what ran and where its output is.
