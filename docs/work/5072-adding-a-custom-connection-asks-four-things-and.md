---
kind: work
status: doing
updated: 2026-12-08
priority: P3
challenge: B
scores: 2,1,1,2,2
area: client
lane: wt/agent-a7b5b12eccfd1d21b
plan: custom-endpoints
---

# Adding a Custom connection asks four things, and the rest is fixed where it shows

## What

Trim the Custom add flow to: URL, key, model, and "What is it?". "What is it?" defaults to "OpenAI-compatible API (the basics)", and detection pre-selects it. Protocols sit under a collapsed More, with chat completions ticked.

On the preset screen:

- an "Add a sampler for this server" action lists the knobs this connection does not take yet and turns one on for the connection;
- an "Add a this-server parameter" action opens the typed parameter form.

A turn refused with a structured spelling that names a field or a role rule offers a one-click fix saved on the connection, such as "Stop sending Top K to this connection" or "Use stricter role handling for this connection". Loosening is never automatic.

Owner (deja:61275a0a-0c69-4e70-a7df-96caa953232b): "isnt that flow user friendly?".

## Why

Asking for protocols, server type, samplers and turn rules up front is a wall of choices for a user who has only a URL and a key, and a server's first refusal is the moment the user learns what to change.

## Done when

The add dialog for Custom shows only the four fields with More collapsed, the preset screen's add-sampler action turns a knob on for the Chat connection, and a scripted refusal naming `top_k` offers the fix that removes it from the next turn's body.

## Evidence

Filled at landing: what ran and where its output is.
