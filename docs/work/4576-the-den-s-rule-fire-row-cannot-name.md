---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: client
lane: tail-polish
plan: buddy
---

# The Den's rule-fire row cannot name the room a rule fired in

## What

`automation.listBuddyFires` is a newest-N tail across every room (4573's lane), so the Rule fires row names the rule and the action's effect but not the room the rule belongs to. The Den's context state has no chat to name, and the read deliberately takes no id.

## Why

A rule can be chat-scoped; the same rule name can exist in two rooms. A person reading the familiar's fires cannot tell which room changed, which is the one thing a fire record is for.

## Done when

The row names the room a chat-scoped rule fired in (the rule's chat, resolved through the owner's chats), or the read says plainly that a global rule has no room; a case drives one chat-scoped and one owner-global fire and asserts what each row names.

## Evidence

Filled at landing: what ran and where its output is.
