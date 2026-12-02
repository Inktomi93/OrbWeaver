---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: server
lane: rule-authoring
plan: buddy
---

# The familiar can propose a new rule but cannot read or tune an existing one

## What

`draft_proposal` writes a rule file into `proposals/rules/` and the user approves it on the proposal card (`contracts/src/buddy/index.ts:378-384`, `expert-tools.ts:200-222`). `buddyRuleProposalSchema` is `automationRuleEditableSchema` plus a `chatId` (`:81-83`): a full new rule, with no way to name an existing one.

So the familiar can author but cannot find, explain or tune what the user already has — the half of the settings experience the owner asked for by name. A rule row reads through `automation.listRules`, and an edit through the same update verb the editor's autosave uses; neither is reachable from a buddy turn.

## Why

'Tune my welcome-back rule to fire less often' is the most common automation request there is, and today the familiar has to ask the user to open the editor. Reading a rule also makes a proposal trustworthy: an edit the user can compare against a row they can see.

## Done when

A rule can be listed and explained in the host's words, including its trigger, its predicate's meaning and its actions; an edit is a proposal that names the rule, approved on the same card, and refused if the row changed since it was read (the row's own fingerprint, the one the editor's autosave keeps); a test drives 'tune this rule's cooldown' from a buddy turn to the applied row, and a delete is refused without an explicit ask.

## Evidence

Filled at landing: what ran and where its output is.
