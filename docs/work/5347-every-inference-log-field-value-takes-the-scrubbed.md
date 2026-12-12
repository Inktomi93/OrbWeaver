---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: security
plan: typed-enforcers
---

# Every inference log field value takes the scrubbed brand or an own value

## What

The inference log port brands only named fields (message, err, error, cause, detail, reason, body, reported, authError); any other field name accepts a raw string. Type every log field value the way `OwnPart` admits parts, so provider text in any field fails tsc. Source: `reports/security/2026-12-11-sl13-5312-review.md` leg 4 R1; today's nine plain-string fields hold the app's own values.

## Why

A new log field added with provider text would bypass the brand by name alone.

## Done when

A `.test-d.ts` case logging raw provider text under a new field name fails tsc, and the real tree compiles.

## Evidence

Filled at landing: what ran and where its output is.
