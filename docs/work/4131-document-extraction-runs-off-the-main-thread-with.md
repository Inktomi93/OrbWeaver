---
kind: work
status: open
updated: 2026-12-13
priority: P2
challenge: C
scores: 2,1,1,1,0
area: security
plan: import-robustness
---

# Document extraction runs off the main thread with a deadline and inflation caps

## What

packages/server/src/infra/extraction/loaders/pdf.ts runs pdfjs-dist on the app's main thread with no deadline or memory bound and without isEvalSupported false; the docx and epub loaders unzip with fflate and may not cap inflation.

## Why

Uploaded documents are attacker bytes; a hostile PDF or zip can stall or exhaust the server beside every session.

## Done when

Extraction runs in a Worker with resourceLimits and a deadline, pdf.js has isEvalSupported false, the zip loaders cap inflated size and entry count, and tests prove a hostile file is refused without stalling the app.

## Evidence

Filled at landing: what ran and where its output is.
