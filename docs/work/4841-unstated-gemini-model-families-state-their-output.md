---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,2,1,1,0
area: inference
plan: model-facts
---

# Unstated Gemini model families state their output

## What

The Gemini catalog lists the robotics-er, computer-use, antigravity, deep-research, omni and transcribe families as chat models because no curated row states their output. State each family's output and served tasks in the Google curated rows with a cite from Google's model docs, or record that it is chat. Source: `reports/lanes/2026-12-05-model-lists-catalog.md`.

## Why

A model offered as a chat model that cannot chat fails at send; the picker should only list what a binding can use.

## Done when

Each listed family has a curated row with a cite or a recorded chat verdict; a catalog case shows each non-chat family absent from the chat picker.

## Evidence

Filled at landing: what ran and where its output is.
