---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: B
scores: 2,1,1,2,2
area: client
plan: custom-endpoints
---

# A Custom connection declares typed parameters the preset renders as controls

## What

Let a Custom connection declare parameters our vocabulary does not model: label, body key, type (number, slider, toggle, select or text), range or options, and default.

- The preset deck renders them as a "This server" cluster while that connection is the Chat connection, and stores values in the preset.
- They ride the route body extras.
- A parameter whose body key matches a modelled knob's wire name is refused with a pointer to that knob.

Owner (deja:61275a0a-0c69-4e70-a7df-96caa953232b) pointed at the SillyTavern Custom Sliders and CustomParameters extensions.

## Why

Today a server-specific knob such as `mirostat_tau` on an unknown server or a vendor's own field can only be sent as raw body YAML, with no control in the preset and no check.

## Done when

A component case shows a declared slider in the preset deck only while its connection is the Chat connection, a node case shows its stored value in the request body, and a shadowing body key is refused.

## Evidence

Filled at landing: what ran and where its output is.
