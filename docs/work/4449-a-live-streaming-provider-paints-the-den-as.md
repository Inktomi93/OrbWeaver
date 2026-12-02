---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,1,1,2,1
area: buddy
lane: live-pair
plan: buddy
---

# A live streaming provider paints the Den as it generates

## What

4437's stream is proved by a CT that holds the model call open and by unit tests on the live-only `stream` frame; no real provider has ever been watched painting the Den. The lane's flag: run one build on a plain chat-completions provider (the local engine on `qwen3.8-flash-next`, or a hosted row) through a snap stage and record what the Den showed while the model generated — the reasoning, the partial reply, then the stored step replacing the tail — with the model named in the evidence.

## Why

The contract change is real and the sink is wired, but a live provider is the only thing that can show the tail actually arriving rather than the store-then-report path a scripted provider exercises.

## Done when

A snap drive on a streaming provider captures the Den mid-generation (console text or a PNG at two ticks) showing the step's own words before its stored entry lands, names the model and the run slot in the evidence, and finds no console error; a provider that does not stream says so in the evidence rather than passing silently.

## Evidence

Filled at landing: what ran and where its output is.
