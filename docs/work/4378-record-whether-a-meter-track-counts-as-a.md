---
kind: decision
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,0,0,2,1
area: ui
lane: client-p3
plan: buddy
---

# Record whether a meter track counts as a frame

## What

The Den phone fix treats a meter's track as a control, like its fill, so it does not count toward the one-frame-level rule; that ruling lives only in a commit message.

## Why

An unrecorded ruling gets reversed by the next reviewer or applied inconsistently.

## Done when

The density law states whether a meter track is a frame, with the reason, and the phone frame CT follows it.

## Evidence

Filled at landing: what ran and where its output is.
