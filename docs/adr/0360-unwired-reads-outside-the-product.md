---
kind: adr
status: active
updated: 2026-11-29
---

# A member picked by name for a reader outside the product counts as read

## Context

Some readers of a member live outside the product code the unwired graph walks: a person reading a bug bundle or a debug route, the dev tooling, SillyTavern reading an exported file, a provider or a model filling a schema, and an operator reading a log. The scans reported those members as unread, and the judged keeps cited only dated owner rulings. The owner ruled that snap runs against the dev build with the `__orb` bridge installed and that production never ships the bridge, and that whatever snap reads counts as used and that the dev bridge exists for tooling to read. Snap's `--eval` is how agents drive the app, and its script text is runtime input the graph cannot see.

## Decision

A member counts as read when production picks it by name for one of these readers. The bug-report bundle a user downloads. A debug route's projection. Every member our own `declare global` dev bridge publishes, read by name or not, because snap's `--eval` drives read it, and a member a script under tooling/src/snap/ reads. A member of a global no publish of ours fills stays judged. A member of a running server's answer that the stack tooling under tooling/src/stack/ reads by name. A field picked by name into a log call's fields; a log call that spreads a scope object built only for that line reads each of that object's fields. A key an outside input fills, such as a provider reply, a card file, a model's structured output or a row an earlier release stored, stays in the schema that validates it. A member of a file the SillyTavern export writes counts as read when SillyTavern's parser of that file reads it. A member that only rides a whole-object dump, such as a whole record, a whole error or a whole response body, is not read. Where the graph can see the pick, a reported row is a tool false positive and gets a tool fix; a deliberate entry in the review ledger, tooling/src/unwired/ledger.jsonl, that cites this decision holds the row until that fix lands. Homes: tooling/src/unwired/ledger/ledger.ts, docs/law/unwired-fields-scan.md, docs/law/unwired-graph-member-rows.md.

## Consequences

Each deliberate keep for these readers cites this decision and names the read. A keep whose claimed read does not exist is removed and its row goes to a delete or show item. Other tooling reads, such as ui-facts, tests and ui-audit outside its page scripts' DOM reads, still only annotate a finding (D357).

## Alternatives rejected

Count every read under tooling as use: rejected, a test or an audit tool is no user of the data. Keep citing dated owner rulings: rejected, a deliberate entry needs a ledger line.
