---
kind: bug
status: open
updated: 2026-12-05
priority: P2
challenge: C
scores: 1,0,1,1,1
area: client
plan: model-facts
---

# A pinned route with no Auto route to offer shows no way to the connection

## What

`CONNECTION_FIXABLE_FAILURE_REASONS` leaves out `provider_uncomposable`, so a host whose pinned turn cannot compose and has no Auto route reads the failure copy with no Open Connections action and no other way to the fix. Add the reason to the fixable set and split the CT loop that fakes each fixable reason as a provider HTTP error, so the uncomposable case drives the real refusal. Source: the swap UX fix-leg report.

## Why

A refusal that names a fix the user cannot reach from where they stand leaves them stuck in the chat.

## Done when

A pinned uncomposable turn with no Auto route shows Open Connections on the failure line, with a CT at 390 and desktop driven by the real refusal, red when the reason is removed from the set.

## Evidence

Filled at landing: what ran and where its output is.
