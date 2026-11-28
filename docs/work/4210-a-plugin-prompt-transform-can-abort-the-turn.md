---
kind: work
status: doing
updated: 2026-11-28
priority: P2
challenge: B
area: plugins
lane: wt/agent-a9f2dcdb9c0293c9e
plan: unwired-code
---

# A plugin prompt transform can abort the turn it rewrites

## What

packages/plugin-sdk shared.d.ts promises a prompt transform may return {abort}, but the automation apply returns a string (automation/engine/prompt-transforms.ts) and the plugin apply returns the guest string (plugin/substrate/registrar.ts), so the abort never reaches the turn and transformId has no reader.

## Why

Owner ruling: make abort work; a plugin that believes it stopped a turn and did not is a broken promise to plugin authors.

## Done when

The transform result carries an abort case the turn path honors, ending the turn before the provider call with a notice naming the plugin and its transformId; a guest-driven int test through a real plugin child aborts a turn, and a control transform that rewrites still sends.

## Evidence

Filled at landing: what ran and where its output is.
