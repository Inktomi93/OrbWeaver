---
kind: bug
status: doing
updated: 2026-12-01
priority: P2
challenge: B
scores: 1,2,1,2,1
area: buddy
lane: server-facts
plan: buddy
---

# A hatch on an estimated-window connection runs the familiar at a guessed context size

## What

A local build ended `step-limit` with no proposal because the e2e connection declared no context window: the resolver's 8192-token guess sized the familiar's context, so it compacted after each skill read and re-read. The same model with a declared 32768 window built the plugin. The harness now declares the window (4434). The product side: a user who adds a custom or local connection with no window gets the same guess, and the connection's Context window fact already marks it estimated. Decide whether the hatch and the familiar's context readout must say the window is a guess and offer the setting, and prove a hatch on an estimated-window connection either shows that or names the window when a build stops.

## Why

A user on a local model gets nothing after a full build, and streaming the console makes the read loop visible without fixing it.

## Done when

A CT or live drive shows a hatch on an estimated-window connection tells the user the window is a guess and where to set it; a build stopped by the window names it.

## Evidence

Filled at landing: what ran and where its output is.
