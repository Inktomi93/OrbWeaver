---
name: events
description: Subscribe to chat and domain events, read a fact safely, and talk to the installer's other plugins over pubsub.
covers: ChatTriggerType, DomainTriggerType, PluginTriggerFactPayload, PluginTriggerFact, manifest:matchAutomationEvents, hook:chatOpened, hook:messageCommitted, hook:messageEdited, hook:variantSelected, hook:turnStarted, hook:turnCompleted, hook:turnAborted, hook:worldInfoActivated, hook:personaSwitched, hook:chatCreated, hook:reactionsChanged, hook:messageHidden, hook:messagesDeleted, hook:chatUpdated, hook:wiEntryAttached, hook:wiEntryDetached, hook:character.updated, hook:asset.created, hook:persona.updated, hook:world-info.updated
---

# Events

## Subscribing

`events.on(type, handler)` subscribes to one event. `type` is a `ChatTriggerType` (the `chat` bus) or a
`DomainTriggerType` (the `domain` bus). The full list with its bus is in `/sdk/shared.d.ts`.

The handler receives a `PluginTriggerFact`. Its `bus` and `type` say which event it is. The rest of the
`PluginTriggerFactPayload` is filled per type, so read every field behind `?.`:

```ts
host.events.on("messageCommitted", async (fact) => {
  try {
    const text = fact.message?.content;
    if (text === undefined || fact.chatId === null) return;
    // react to the message
  } catch (error) {
    host.log.error(`messageCommitted: ${String(error)}`);
  }
});
```

A domain fact has `chatId: null`. A `turnCompleted` fact has `turn` and no `message`.

## What is delivered

- Delivery is filtered to what the installer may see.
- By default a handler receives only facts a person caused. Set `matchAutomationEvents: true` in the manifest to also
  receive facts that rules or plugins caused.
- A fact your own plugins raised runs one step deeper than the run that raised it. A chain stops after two steps; the
  next fact is not delivered. Do not design a plugin that relies on chains.

## Pubsub between the installer's plugins

`plugin_events` opens a private channel between plugins the same user installed.

- `pubsub.emit(name, data)` publishes on your own channel; the host stamps your slug. Emits have an hourly ceiling.
- `pubsub.on(emitterSlug, name, handler)` listens to one plugin. A slug that is not installed never fires.
- The handler runs with no room, so put everything it needs in `data`.
- A handler may answer an announcement once. An emit from inside that answer's own delivery rejects with
  `PluginPubsubDepthError`.
