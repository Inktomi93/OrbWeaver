---
kind: work
status: open
updated: 2026-12-12
priority: P2
challenge: A
scores: 2,1,2,2,2
area: security
plan: typed-enforcers
---

# Provider text reaches a user-visible error only as a scrubbed brand

## What

Add a branded `ScrubbedText` that only the scrubber produces, and make `ProviderError`'s message and every diagnostics display field accept only that brand, so provider text that skips the scrub fails `tsc`. `orb/no-hand-built-scrub` and `orb/scrubber-home` police how scrubbing is written, not whether it happened. Follows 5298 and 5299, whose lane fixes the two known leaks by hand; this makes the next one a compile error.

## Why

Both secret leaks the inference review found were scrub passes skipped on one path; a brand closes the class, not the instance.

## Done when

Constructing a `ProviderError` or a diagnostics field from a raw provider string fails `tsc`, every existing path goes through the scrubber, and a test plants an echoed key on each path.

## Evidence

Filled at landing: what ran and where its output is.
