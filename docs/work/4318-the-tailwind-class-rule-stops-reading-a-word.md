---
kind: tooling
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,0,0,1
area: tooling
plan: test-foundation
---

# The Tailwind class rule stops reading a word ending in an exclamation mark as an important modifier

## What

Narrow the class rule's important-modifier pattern so ordinary copy ending in `!` is not read as a Tailwind class.

## Why

The buddy Den copy lost its exclamation marks to get past the rule, which reads any word ending in `!` as Tailwind's important modifier.

## Done when

A copy string ending in `!` passes, and a real `!important` class form is still refused, with both cases in the rule's tests.

## Evidence

Filled at landing: what ran and where its output is.
