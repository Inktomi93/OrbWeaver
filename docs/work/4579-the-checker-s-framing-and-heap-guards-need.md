---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,2,2,2
area: server
lane: checker-seam
plan: buddy
---

# The checker's framing and heap guards need a sandbox seam

## What

The malformed-framing, second-verdict and heap/silent-death guards in `packages/workbench/src/check-command.ts` cannot be entered through a real child: `check-child.ts` fixes the framing and the toolchain derives the verdict, and a real 512 MiB exhaustion is not a test. They are the boundary that protects the host from a child that lies or dies, so they cannot be deleted — only reached through an injected verdict source or a sandbox factory.

## Why

A security boundary nothing exercises is a boundary that rots silently; the alternative, deleting it because a test cannot reach it, is worse.

## Done when

The checker takes its verdict source (or its sandbox) as an injected dependency, the production composition passes the real child, and a scripted source drives each guard — malformed framing, a second verdict, a silent death and the heap cap — killing the listed mutants.

## Evidence

Filled at landing: what ran and where its output is.
