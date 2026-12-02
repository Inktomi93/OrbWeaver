---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: ui
lane: client-p3
plan: buddy
---

# A layout string on a Stack is legal by the letter and outside the thesis

## What

`packages/client/src/features/buddy/components/den-context-tabs.tsx:25,55` puts `SCENE_HOST = "relative"` on a `Stack` to position the `Skeleton placed="fill"` over the `PixelScene`. No CSS file and no inline style is added, and `orb/no-raw-intrinsic-paint` only refuses lowercase JSX elements (`tooling/src/eslint/ui-intrinsics.ts:1-16`), so the check passes and §4.2's closed path set is not violated. It is still a paint value carried in a className string because the layout primitive has no `position` prop.

## Why

The law's answer to layout is a primitive prop, and the lint's letter is narrower than that thesis. A legal-but-off-thesis string is the crack the next raw class widens, and the audit found it by reading rather than by a gate.

## Done when

Either the layout primitive gains the `position` axis this needs, so the string goes and every surface that positions a child over another composes it, or the law records why this one string is the exception. The decision says which, and a check keeps a new raw paint string out.

## Evidence

Filled at landing: what ran and where its output is.
