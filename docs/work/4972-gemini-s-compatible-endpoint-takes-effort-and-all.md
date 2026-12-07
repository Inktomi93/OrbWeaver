---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# Gemini's compatible endpoint takes effort and all-thought replies

## What

From the cross-route suite (4961): Gemini via `/v1beta/openai` sends no `reasoning_effort`; a set effort and off both ride as `chat_template_kwargs` thinking on. A capped reply that is all thought ends on an `extra_content` delta with no content and fails (signature `the delta key "extra_content" arrived`), seen on Gemini 3.8 Flash, 3.6 Flash and 3.1 Pro.

## Why

The effort the user picked never reaches Gemini, and a valid capped thinking reply fails the turn.

## Done when

Compat sends the effort its facts state, and an all-thought capped reply completes as a reasoning-only turn, each red-first.

## Evidence

Filled at landing: what ran and where its output is.
