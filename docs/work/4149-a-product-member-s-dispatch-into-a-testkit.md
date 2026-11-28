---
kind: bug
status: doing
updated: 2026-11-28
priority: P2
challenge: B
area: tooling
lane: wt/agent-a880ecc8557247461
plan: unwired-code
---

# A product member's dispatch into a testkit fake does not keep the fake's module live

## What

In the unwired graph, a testkit object-literal method that fills a product interface member gets a run edge from that member (graph/build.ts #literals, #dispatch), and sites.ts #declarationEdges links the method to its module, so the whole testkit module counts as live. A probe showed a testkit-only unit beside such a fake reports in no bucket; without the fake it lands in testkit-only.

## Why

Every testkit file that holds a fake hides its other testkit-only and dead units from the scan.

## Done when

A dispatch edge into a file under tests/ does not make that module live for product reach, the probe's unit reports testkit-only, and a whole-tree run lists the units that move.

## Evidence

Filled at landing: what ran and where its output is.
