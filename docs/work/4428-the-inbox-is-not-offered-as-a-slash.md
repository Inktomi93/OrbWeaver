---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,1,2,0
area: client
plan: buddy
---

# The inbox is not offered as a slash command beside its unread count

## What

On the owner's install (v0.7.1) the inbox appears as a slash command, and the same row also shows the inbox's unread count. A command entry is an action to run, and a live count belongs on the bell; the two mixed read as odd. Find where the inbox is listed as a command, decide whether it belongs among commands at all (a palette 'Open inbox' row is fine, a chat slash command is not), and keep the unread count on the bell only.

## Why

A count on a command row reads as a broken badge and makes the inbox look like a chat command.

## Done when

The inbox is reachable from the bell and, if kept, an 'Open inbox' palette row with no count; no chat slash command lists it; a CT covers the palette row.

## Evidence

Filled at landing: what ran and where its output is.
