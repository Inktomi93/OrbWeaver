---
name: chat
description: Read a room, write its variables with compare-and-set, offer quick replies, ask for a turn and post a notice.
covers: ChatHandle, MessageRole, PluginMessageView, PluginCharacterView, PluginVariableOp, PluginVariablePrecondition, PluginVariableWriteResult, PluginNotificationRecipient
---

# Chat

## The room handle

`host.chat.current()` returns a `ChatHandle` for the room the invocation runs in. It is opaque and valid only inside
that invocation. Pass it back to room calls; never store it, compare it or build one. Outside a room (a domain event,
a pubsub delivery, the palette on a non-chat screen) `current()` throws, so check where your handler runs.

## Reading

- `chat.listMessages(chat, { limit })` returns recent `PluginMessageView` rows, oldest first: `role` (a `MessageRole`),
  `authorDisplayName`, `characterId`, `seq` and `content`. It shows only what the installer may see.
- `chat.getVariables(chat)` returns the room's variables as strings.
- `chat.listCharacters(chat)` returns the room's character seats as `PluginCharacterView`. A room the installer is not
  in answers `[]`.

## Writing variables

`chat.applyVariableOps(chat, ops, expect?)` applies `PluginVariableOp` deltas: `set`, `add`, `inc`, `dec`, `delete`. It
needs host authority.

Pass `expect`, a list of `PluginVariablePrecondition`, whenever the new value depends on the old one. The write lands
only while each named key still holds the value you read (`null` means unset). The answer is a
`PluginVariableWriteResult`: `applied`, or `stale` with `actual`, the live values. A stale answer wrote nothing.

```ts
async function tick(chat: ChatHandle): Promise<void> {
  let current = (await host.chat.getVariables(chat)).clock ?? null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const next = String((Number(current) || 0) + 1);
    const result = await host.chat.applyVariableOps(chat, [{ op: "set", key: "clock", value: next }], [{ key: "clock", expected: current }]);
    if (result.outcome === "applied") return;
    current = result.actual.clock ?? null;
  }
}
```

## Quick replies, turns and notices

- `chat.surfaceQuickReply(chat, choices)` shows a capped set of chips; each sends its `sendText` when picked.
- `chat.requestTurn(chat, { speakerCharacterId, guided })` asks for a model turn. It spends, and without host
  authority it becomes a confirm card.
- `notifications.post(chat, recipient, message)` posts a durable notice. `recipient` is a
  `PluginNotificationRecipient`: `"host"` or `"all_members"`. Each room has a cooldown between notices.
- For a short reply to the person who just acted, use `ui.toast` instead (load `ui-commands`).
