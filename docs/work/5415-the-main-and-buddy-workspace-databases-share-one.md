---
kind: tooling
status: open
updated: 2026-12-13
priority: P2
challenge: A
scores: 2,2,1,2,2
plan: package-and-domain-layering
---

# The main and buddy workspace databases share one rule table

## What

Owner-approved (deja:53a51efa-f1a9-4ba1-b5f4-e18167c87fd4): wherever a rule set exists for one surface, derive the sister surface's rule from the same table, never from a hand copy. The buddy workspace database's rules (`chat_*` tables, schema and query guards) and the main `@orb/db` rules are kept by hand. Find every rule pair kept separately for the two databases (dependency-cruiser rules, ESLint table-import bans, `MINT_IMPORTERS` rows, raw-SQL rules), and generate both sides of each from one shared table.

## Why

Two hand-kept rule sets for two databases drift: a guard added to one leaves the other open.

## Done when

Each such rule pair is generated from one table, and each generated rule refuses a planted violation on both databases.

## Evidence

Filled at landing: what ran and where its output is.
