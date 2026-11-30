---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: connections
---

# A custom OpenAI connection with server detection works against llama-swap

## What

A custom-openai connection with server detection on, pointed at a llama-swap endpoint, fails every call with "the provider doesn't serve that model"; with detection off the same connection works.

## Why

The owner's local models run behind llama-swap, so the default connection setup cannot reach them.

## Done when

Detection on a llama-swap endpoint identifies the server and the connection's calls succeed; a scripted-edge test with llama-swap's model listing covers it.

## Evidence

Filled at landing: what ran and where its output is.
