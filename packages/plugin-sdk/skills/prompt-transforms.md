---
name: prompt-transforms
description: Rewrite text on its way to the model, stop a turn with a reason, rewrite what the installer's screen shows, and add macros.
covers: PromptTransformPoint, PromptTransformOutcome, transform:user_input, transform:assembled_dynamic, capability:chat.transform
---

# Prompt transforms, display transforms and macros

All three need `chat.transform`.

## Prompt transforms

`transforms.register({ name, point, apply })` rewrites text before the model sees it. `point` is a
`PromptTransformPoint`:

- `user_input`: the member's outgoing draft.
- `assembled_dynamic`: the dynamic half of the assembled prompt.

`apply` receives `{ draft, env: { chatId, vars } }`. `env.vars` holds the room's variables already, so the transform
needs no host call inside its short deadline. It runs only in rooms the installer hosts.

`apply` answers a `PromptTransformOutcome`:

| Answer | Effect |
| - | - |
| a non-empty string | the rewritten text |
| `{ abort: reason }` | the turn ends before any provider call, and no later transform runs |
| anything else, a throw, a deadline overrun, an empty or blank string | a skip: the text passes on unchanged |

## Stopping a turn

An abort is deliberate. The installer reads "<plugin name> stopped this turn: <reason>", with the reason cut to 200
characters. Everyone else in the room reads only that the room's plugin stopped it, so keep anything private out of the
reason. Write the reason for the installer: say what to change so the next turn goes through.

```ts
host.transforms.register({
  name: "length-guard",
  point: "user_input",
  apply: async ({ draft }) => (draft.length > 4000 ? { abort: "the draft is over 4000 characters; shorten it and send again" } : draft),
});
```

Never rewrite the user's words without telling them. A visible composer command (load `ui-commands`) is usually the
better design for an edit the user should see.

## Display transforms

`transforms.registerDisplay({ name, apply })` rewrites what the installer's own screen shows, after their macros and
display regex and before markdown. `apply` receives `{ text, env: { chatId, messageId } }` and returns a string. It
changes no stored message and no other viewer's screen. A failure skips.

## Macros

`macros.register({ name, description, resolve })` adds `{{plugin_<slug>_<name>}}`. It takes no arguments. `resolve`
runs once per turn and its answer is the substitution; a throw or an overrun substitutes `""`.
