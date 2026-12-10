---
kind: bug
status: open
updated: 2026-12-10
priority: P3
challenge: C
scores: 0,2,2,1,0
area: inference
plan: model-facts
---

# A chat turn moved to another route withholds an image, audio or video part that route's model does not take

## What

After route choice, the attachment fit checks the chosen route's stated input only for document files. Image, audio and video parts are judged by the converter alone. The verdict the chat domain uses before the turn checks the stated input for every kind. So a turn the selector moves to a route whose model states no image input still sends the image. First find a shipped or declared connection whose offered routes differ in media input; then apply the same capability check to every kind in the fit.

## Why

Two verdicts over the same part disagree, and the one that decides what the model receives is the weaker of the two.

## Done when

An executor test on a connection whose second route states no image input, with the turn composed onto that route, shows the image withheld and recorded, red against the current tree. If no reachable route pair differs in media input, the item closes with that evidence instead.

## Evidence

Filled at landing: what ran and where its output is.
