---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 2,2,1,2,0
area: client
plan: connection-setup-polish
---

# The dropped-sampler notice says where to turn the setting off

## What

The warn toast <Knob> wasn't used for this reply (plainNotice in packages/client/src/features/chat/lib/warning-notice.ts) says why but not where the setting lives.

## Why

The user cannot stop the notice or fix the preset from it.

## Done when

The notice names the preset that set the knob, or offers an action that opens it.

## Evidence

Filled at landing: what ran and where its output is.
