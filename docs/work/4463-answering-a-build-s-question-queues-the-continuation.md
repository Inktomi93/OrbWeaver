---
kind: bug
status: open
updated: 2026-12-01
priority: P1
challenge: S
scores: 2,2,3,2,3
area: server
plan: buddy
---

# Answering a build's question queues the continuation behind the build that asked

## What

Live on flash-next, a familiar asked a design question (`ask_user`) and waited. Choosing one of the offered answers sent the reply as a NEW build while the asking build still held the worker, so the Den sat on "This build waits for a free worker" with the old step still reading "Running ask_user…" for over 100 seconds, and the composer said "You can send once this build ends" — the end it waits for is its own. Evidence: snap stage run slots `main-2915722-2026-12-01T21-50-40-598Z` and `main-2930331-2026-12-01T21-52-38-186Z` (at `t+100249ms` still "waits for a free worker"). Either an answer continues the asking build (resume), or the asking build ends its turn when it asks so the worker is free before a reply can arrive; the Den must never tell a person to wait for their own build to end.

## Why

A question that cannot be answered without deadlocking is worse than no question: the familiar asked, the person answered, and nothing moved.

## Done when

Answering an ask moves the session forward with the worker free: the continuation runs (or the asking build ends before the answer is accepted), the queue line never appears for a reply to the build itself, and a test drives ask -> answer -> next step visible with one active workload at a time.

## Evidence

Filled at landing: what ran and where its output is.
