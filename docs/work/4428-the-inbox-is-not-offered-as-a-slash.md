---
kind: bug
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,2,0
area: client
lane: client-p3
plan: buddy
---

# The inbox is not offered as a slash command beside its unread count

## What

On the owner's install (v0.7.1) the inbox appears as a slash command, and the same row also shows the inbox's unread count. A command entry is an action to run, and a live count belongs on the bell; the two mixed read as odd. The list under review is the DEN's own composer, not the app-wide palette: a snap drive of the Den reads its command list as `/build /talk /inbox /compact /new /help` (run slot `reports/runs/snap/main-2143211-2026-12-01T19-59-41-986Z`), and the owner's report came from the same screen (`deja:4ad6bae7-12b6-4c5f-a3b7-8a5ccdf736a9`). Find where that list is built, decide whether the inbox belongs among commands at all (a palette 'Open inbox' row is fine, a chat slash command is not), and keep the unread count on the bell only.

## Why

A count on a command row reads as a broken badge and makes the inbox look like a chat command.

## Done when

The inbox is reachable from the bell and, if kept, an 'Open inbox' palette row with no count; no chat slash command lists it; a CT covers the palette row.

## Evidence

Filled at landing: what ran and where its output is.
