---
kind: work
status: open
updated: 2026-12-10
priority: P3
challenge: D
scores: 1,0,0,1,0
area: inference
plan: model-facts
---

# Inference evidence, Ollama scrub test and readout copy follow-ups

## What

Record the NanoGPT and LiteRouter tool-ceiling probes the curated row in `curated/openai.ts` cites in the law doc that holds probe evidence; make the Ollama error-body test echo the connection's own key so removing the wrapper scrub turns it red; reword the unsent-sampler readout line to say they are the preset's own values ("Your frequency penalty and presence penalty aren't sent on this route"); wrap the 174-character comment line in `packages/ui/src/primitives/toggle/toggle.tsx`.

## Why

The wrap-up fix reviews found them; the Ollama test today stays green with the scrub removed, so it guards nothing.

## Done when

The probes are cited from a law doc, the Ollama test goes red without the wrapper scrub, the readout line names the values as the preset's own, and no comment line in `toggle.tsx` exceeds the house width.

## Evidence

Filled at landing: what ran and where its output is.
