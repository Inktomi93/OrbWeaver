---
kind: work
status: doing
updated: 2026-12-08
priority: P3
challenge: A
scores: 3,2,2,1,3
area: inference
lane: wt/agent-a85729aca2cd88b77
plan: model-facts
---

# Backends take a request narrowed to their own wire

## What

Type the backend registry by wire (`{ [W in Wire]?: Backend<W> }`), dispatch through a generic `run<W>` that takes a request narrowed to W, and make `Resolved<T>` a union over the wires that serve T, narrowed once in the resolver. Then delete the HTTP base-URL throws and the dispatcher's `requireMethod`, which the types rule out.

## Why

Every backend method takes a connection over all wires, so guards that can never fire stand in for a type, and a backend can miss a method its wire serves without the compiler noticing; the trim pass showed no cast-free route short of this redesign.

## Done when

Every world typechecks with no cast, the guards are deleted, and the inference suites pass.

## Evidence

Filled at landing: what ran and where its output is.
