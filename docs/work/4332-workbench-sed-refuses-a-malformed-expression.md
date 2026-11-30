---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: buddy
plan: buddy
---

# Workbench sed refuses a malformed expression

## What

Make the workbench `sed` refuse an unterminated or malformed `s` expression with a non-zero exit, instead of rewriting every line of the file.

## Why

In a live build one bad fix destroyed a plugin's `main.ts` and ended the build.

## Done when

A malformed expression exits non-zero and leaves the file byte-identical, red-first in the workbench suite.

## Evidence

Filled at landing: what ran and where its output is.
