---
kind: tooling
status: doing
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,0,3,2
area: tooling
lane: eslint-parts
plan: cross-platform
---

# No ESLint part needs more memory than a standard macOS runner has

## What

On the macOS contributor runner the tests part of `scripts/eslint-parts.ts` ran many times slower than on the development box while every part peaked at about the same memory, well under what the tests part uses when it has room. The part is running against the runner's memory and spends its time collecting garbage. The parts were sized to the memory bar of the development box, not to the smallest runner the workflow uses. Timings and peaks: the contributor run on the pushed main, the macOS job.

## Why

The owner's rule is that checks fit a standard CI runner, and the contributor proof on macOS spends most of an hour in one lint part.

## Done when

The parts are cut so that none needs more memory than the smallest runner the workflows use, the part test still proves every file is linted once, and the macOS contributor job's lint step finishes in a time in line with the other parts.

## Evidence

Measured peaks from the contributor run's lint step (Windows job, part lines): `tests-dom` 8,936 MiB, `tests-node` 7,541 MiB, `client` 7,560 MiB, `server` 3,901 MiB, `ui` 3,967 MiB, `tests-iso` 2,120 MiB.

Measured on this box (`pnpm lint:eslint:parts`): `tests-node` 10,135 MiB in 106 s and `tests-dom` 10,065 MiB in 93 s; the rest are 2.2-8.4 GiB.

The macOS job's slowest lint part was `server` at 276 s and `ui` at 138 s; the multi-hour stall is not the lint step (see the new dev-capture item). The fix remains a program-level split: the two test parts hold one typed program each, so splitting the file list alone does not lower the peak.
