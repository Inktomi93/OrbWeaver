---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: D
scores: 1,0,0,0,1
area: tests
plan: test-foundation
---

# The SDK stand-in process has neutral slot names for valid frames

## What

The suites that script valid raw SDK frames through the policy scenario of the scripted agent-sdk child (tests/support/node/sdk-scripted-child.ts) name each frame's parent identity in policy.frames\[].slot. They use the malformed-frame slots (bad-meta-\*) of SDK_SCRIPT_FRAME_NAMES in tests/support/node/contract/sdk-process.ts, because that list has no neutral slot for a valid frame.

## Why

A slot named for a malformed frame misleads the next reader of a valid-frame case.

## Done when

SDK_SCRIPT_FRAME_NAMES offers neutral slot names for valid frames, and every policy.frames\[].slot that scripts a valid frame uses one.

## Evidence

Filled at landing: what ran and where its output is.
