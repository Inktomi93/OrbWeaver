---
kind: bug
status: open
updated: 2026-11-30
priority: P3
challenge: C
area: buddy
plan: buddy
---

# The familiar's chat window budgets everything it sends

## What

`windowOf` in the buddy chat verb budgets the chat history against the whole sendable share and leaves out the chat prompt, the voice block and the tool definitions, so a full window can exceed the model's context. Count every part the call sends, as the build loop now does.

## Why

A long chat with the familiar can overflow a small model's context and fail.

## Done when

A chat whose history fills the window stays within the context once the prompt, voice and tools are counted; a red-first case at the boundary covers it.

## Evidence

Filled at landing: what ran and where its output is.
