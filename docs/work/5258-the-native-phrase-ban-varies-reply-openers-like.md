---
kind: work
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# The native phrase ban varies reply openers like the antislop proxy

## What

Owner: "anything we can natively put in orbweaver and would be usable for other folks we should build" (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Port the proxy's opener variety (`vary_openers`, `opener_weight`, `overused_openers` in `/home/inktomi/inktomi-stack/llm/samplers/antislop/proxy.py`) into the native ban: a preset knob that looks back N assistant replies and pushes down their first words, so a server with no proxy gets the same behaviour. Read the proxy and its tests in full first and keep its semantics or record each difference.

## Why

Opener variety is the one proxy feature the native ban lacks, so without it the owner cannot retire the proxy and other users never get it.

## Done when

- [ ] A preset with opener variety set pushes down recent openers on a native-ban row, proven through the composed root with a red-first test.
- [ ] The knob is offered only where the native ban runs, and a stored value elsewhere is a named drop.

## Evidence

Filled at landing: what ran and where its output is.
