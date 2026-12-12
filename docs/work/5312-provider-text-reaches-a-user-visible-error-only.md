---
kind: work
status: doing
updated: 2026-12-12
priority: P2
challenge: A
scores: 2,1,2,2,2
area: security
lane: wt/agent-a6164f7b4aaab9418
plan: typed-enforcers
---

# Provider text reaches a user-visible error only as a scrubbed brand

## What

Add a branded `ScrubbedText` that only the scrubber produces, and make `ProviderError`'s message and every diagnostics display field accept only that brand, so provider text that skips the scrub fails `tsc`. `orb/no-hand-built-scrub` and `orb/scrubber-home` police how scrubbing is written, not whether it happened. Follows 5298 and 5299, whose lane fixes the known leaks by hand; this makes the next one a compile error. The sl13 security review (`reports/security/2026-12-11-sl13-review.md`) sets the coverage: besides the message, the free-string fields `detail`, `requestId` and `imageRefusals[].message`; the type of `cause`, so a raw object cannot ride the chain into a log serializer; warning text; display fields outside `runTask`; and one home for the three credential-name lists that can drift apart today.

## Why

Both secret leaks the inference review found were scrub passes skipped on one path; a brand closes the class, not the instance.

## Done when

Constructing a `ProviderError`, any of its free-string fields, its cause, a warning text or a diagnostics field from a raw provider string fails `tsc`; the credential-name lists have one home; every existing path goes through the scrubber; and a test plants an echoed key on each path, including the serialized log output.

## Evidence

Filled at landing: what ran and where its output is.
