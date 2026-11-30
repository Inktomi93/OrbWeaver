---
name: storage
description: The plugin's private key-value store, the installer's global variables, and the compare-and-set loop.
covers: capability:storage.kv, capability:global_vars
---

# Storage

## The plugin's own store

`storage.kv` gives each plugin a private store per installer. Keys and values are strings. The number of keys and the
size of a value are capped; a key or value that holds a NUL character is refused.

- `storage.get(key)` returns the value or `null`.
- `storage.set(key, value)` and `storage.delete(key)` write.
- `storage.list(prefix)` lists keys.
- `storage.compareAndSet(key, expected, next)` writes only while the key holds `expected` (`null` means the key must
  not exist). It answers `{ applied, current }`.

Keep state per install, never per room: a tool handler has no stable room identity. Store JSON as text and parse it
on read.

## Compare-and-set for derived values

Handlers run concurrently: a message event, a tool call and a surface action can each wait on a host call between your
read and your write. A plain `get` then `set` loses updates. Any value computed from its previous value goes through
`compareAndSet` in a bounded loop. There is nothing to wait on, so the loop simply retries:

```ts
async function bump(key: string): Promise<string | null> {
  let current = await host.storage.get(key);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const next = String((Number(current) || 0) + 1);
    const result = await host.storage.compareAndSet(key, current, next);
    if (result.applied) return next;
    current = result.current;
  }
  return null;
}
```

Decide what a contended `null` means for your plugin, and log it.

## Global variables

`global_vars` reads and writes the installer's global `{{getglobalvar}}` namespace with `variables.get`, `set` and
`delete`. Other plugins and the user's own macros share it, so prefix your keys with the plugin's slug.

The scripted UI reaches both stores through `orb.ui(1).host.storage` and `.variables`.
