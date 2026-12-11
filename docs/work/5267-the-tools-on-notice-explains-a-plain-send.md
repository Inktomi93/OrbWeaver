---
kind: bug
status: doing
updated: 2026-12-11
priority: P3
challenge: D
scores: 1,0,0,1,0
area: chat
lane: wt/agent-a27ae22252c572ab4
plan: model-facts
---

# The tools-on notice explains a plain send, not Continue

## What

Found by the 4044 rendered review on the Marinara preset (deja:bf25abe9-2547-406e-bdac-86038ecedfb0; `reports/ux-reviewer/2026-12-11-4044-rendered.md`, Final section). On a plain send with tools on, the turn raises "Tools were on, so the reply wasn't continued", copy written for Continue, so the reader is told about an action they did not take.

## Why

A notice that names the wrong action teaches the reader something false about what happened.

## Done when

- [ ] A plain send with tools on raises no Continue wording, and Continue with tools on keeps its notice, each proven by a CT.

## Evidence

Filled at landing: what ran and where its output is.
