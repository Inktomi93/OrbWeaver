---
kind: bug
status: open
updated: 2026-12-05
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Google sends a tools turn without its tools where every other wire refuses it

## What

The rebuilt tools planner keeps parity with a per-wire table in which the Google wire withdraws an uncarried tool set with a warning while every other wire refuses the turn. A tools turn the route cannot carry should be decided by one rule across wires. Decide whether withdraw-with-warning or refuse is right from what the caller asked (a forced tool round must refuse; an offered set may withdraw with a warning), apply it to every wire, and record the behaviour change. Source: the 4759 lane report.

## Why

The same unservable ask gets a reply on one wire and a refusal on the others, which a caller cannot predict.

## Done when

One rule decides an uncarried tool set on every wire, each wire's case shows it, and the change is a register entry with its source.

## Evidence

Filled at landing: what ran and where its output is.
