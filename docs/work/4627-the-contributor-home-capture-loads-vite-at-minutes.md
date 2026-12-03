---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: B
scores: 2,2,2,1,1
area: tests
lane: capture-proof
---

# The contributor Home capture loads Vite at minutes per module on the runner and eats the job

## What

The contributor proof's Home capture runs `pnpm snap --cold-start` against a dev server started by `ci:contributor-ready`. On the macOS runner that dev server took about two minutes per module to load (`vite:load 132629.58ms [fs] /src/features/rpg/...`, and the same for dozens of siblings), so the job sat in that step for hours and hit the job cap; the Windows job hit it too.

The lint step is not the cause: its slowest part was minutes, and its peaks are a separate item. The capture is the step that never finished, and a longer job cap only buys more thrash.

## Why

The weekly cannot report on the contributor path at all while this step runs for hours, and the cap change now hides it behind a longer wait. The proof should bound the capture, not outwait it.

## Done when

The Home capture completes inside a bounded step time on the smallest runner the workflow uses, with the dev server's readiness measured rather than assumed, and the contributor job reaches its checks; a capture that exceeds its bound fails by name instead of consuming the job.

## Evidence

Filled at landing: what ran and where its output is.
