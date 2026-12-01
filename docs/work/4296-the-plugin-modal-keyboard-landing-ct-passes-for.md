---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,3,1,2,0
area: plugins
plan: test-foundation
---

# The plugin modal keyboard landing CT passes for the enum argument form

## What

Find why the enum argument case of `plugin-modal-keyboard-landing` (near line 122) fails on main and fix the cause in the product or the test.

## Why

A clean main worktree reproduces the failure, so every CT sweep reports it red with no verdict on the keyboard landing it guards.

## Done when

The case passes on main with the cause named in the commit, red when the cause is put back.

## Evidence

Filled at landing: what ran and where its output is.
