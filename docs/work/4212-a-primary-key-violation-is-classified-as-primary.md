---
kind: bug
status: open
updated: 2026-11-28
priority: P3
challenge: C
area: db
---

# A primary key violation is classified as primary-key, not unique

## What

isConstraintViolation in @orb/db reports a PRIMARY KEY violation as unique, because SQLite's message reads 'UNIQUE constraint failed' for both; the house node:sqlite driver now carries extendedCode, which tells them apart.

## Why

A caller that maps a duplicate id to a friendly conflict can hide a key collision that is a bug.

## Done when

isConstraintViolation reads extendedCode and reports primary-key separately; every caller keyed on unique is checked and keeps or changes its handling with a reason; tests cover both violations.

## Evidence

Filled at landing: what ran and where its output is.
