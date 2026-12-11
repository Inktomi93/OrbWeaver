---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: client
plan: model-facts
---

# The connection editor's model list is open at rest and pushes the form below the fold

## What

Collapse the model picker's list in the connection editor once a model is picked, or size it to its rows, so Name, Purpose and the tiers are not pushed below the fold by a tall empty panel.

## Why

The UX review of the wrap-up surfaces found it on the editor with one model (finding 1 of surface 1). 5201 left it: ModelPicker draws its list at the grow size by design (listSize in packages/ui/src/primitives/command/variants.ts), so the change is a picker design change that also touches the add dialog and the add-model dialog.

## Done when

The editor with one model listed shows the picked model without a tall empty list, a CT measures the editor's Name field inside the first screen at the phone width, and the add dialog's picker still shows its list while a model is being chosen.

## Evidence

Filled at landing: what ran and where its output is.
