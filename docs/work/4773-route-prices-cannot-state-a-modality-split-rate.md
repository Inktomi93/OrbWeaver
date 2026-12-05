---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 1,1,1,1,2
area: inference
plan: model-facts
---

# Route prices cannot state a modality-split rate or a dated price step

## What

`tokenPricingSchema` carries one input rate (with prompt-length tiers), so it cannot state a model that bills audio input above text input (Gemini 3 Flash Preview, 3.1 Flash-Lite, 2.5 Flash-Lite) or a price that changes on a stated date (Gemini 3.8 Flash and 3.6 Flash). Those curated rows are left unpriced rather than seeded with a rate that misbills. Add a per-modality input rate and a dated step to the route price shape, its stored parser and the spend fold, then seed those rows. Source: the 4764 lane report.

## Why

A model that bills by modality or by date either records no cost or records a wrong one.

## Done when

The price shape states a per-modality input rate and a dated step, a stored price without them reads back unchanged, and each named model records the right cost on each side of its split, with cases.

## Evidence

Filled at landing: what ran and where its output is.
