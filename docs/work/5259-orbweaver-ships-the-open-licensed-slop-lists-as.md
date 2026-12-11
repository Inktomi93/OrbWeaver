---
kind: work
status: doing
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,1
area: content
lane: wt/agent-a6db13da80b1d43fc
plan: model-facts
---

# Orbweaver ships the open-licensed slop lists as default Word lists

## What

Owner request as in the opener-variety item (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Ship Sam Paech's Apache-2.0 slop lists (`/home/inktomi/inktomi-stack/llm/samplers/antislop/lists/sources/`, `SOURCES.md` records the commit) as default Word lists through `packages/default-content`, with the weights `lists.py` derives mapped onto the Word lists effect scale and the licence notice shipped beside them. Leave out sources with no stated licence (the Sukino list) and the owner's own Flash-Next overlay unless the owner says otherwise.

## Why

With the native ban every user can push down slop, but only if a good list exists; today the lists live only on the owner's box.

## Done when

- [ ] A fresh install offers the shipped lists in the Word lists library, each with its source and licence shown.
- [ ] The entries and weights match what `lists.py` builds, proven by a test over the vendored source, and no unlicensed source ships.

## Evidence

Filled at landing: what ran and where its output is.
