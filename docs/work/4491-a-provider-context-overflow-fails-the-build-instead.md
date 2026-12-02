---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: inference
lane: turn-budget
plan: buddy
---

# A provider context overflow fails the build instead of compacting once

## What

A `prompt_too_long` answer is flattened to a generic `invalid` (`packages/inference/src/backends/agent-sdk/verify.ts:102-104`) and the build ends provider-failed; there is no overflow kind on the error surface and no overflow trigger in the loop. Upstream treats it as a recoverable condition: compact and resend once. Add the kind at the backend boundary where the provider's own words are still available, and a single compact-and-resend on the buddy path, with the second failure ending the build honestly. The `providerFailed` comment that calls this the host's fault changes with the code.

## Why

The familiar's own long history is the likeliest cause of an overflow, and the answer to 'my build forgot what it was doing' should not be a provider failure with no recovery.

## Done when

An overflow keeps its own code through the backends, the loop compacts once and resends, a second overflow ends as provider-failed with that reason, and a test drives a scripted `prompt_too_long` and asserts one compaction and one resend rather than a failed build.

## Evidence

Filled at landing: what ran and where its output is.
