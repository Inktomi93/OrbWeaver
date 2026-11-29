---
name: tools-and-network
description: Register a tool the model can call, and reach an allowlisted host with net.fetch and net.fetchAsset.
covers: capability:tools.register, capability:net.fetch, capability:net.fetch_asset, manifest:netHosts
---

# Tools and the network

## Model-callable tools

`tools.register({ name, description, parameters, handler, displayName, replayHistory })` adds a tool to tool-capable
turns.

- The model sees it as `plugin_<slug>_<name>`, with hyphens in the slug turned into underscores.
- `parameters` is a JSON Schema the host validates. Describe each field plainly; the model reads the descriptions.
- `handler(args)` returns a string, and the model reads exactly that string. Return a short, useful answer, or an
  error sentence the model can act on. Never throw.
- `replayHistory: false` keeps a transient result out of later turns.
- A handler has no stable room. Keep tool state in `storage.kv`.

## Fetch

`net.fetch(url, { method, headers, body })` is performed by the host, never by the guest. It reaches only the hosts in
the manifest's `netHosts`, with `GET` or `POST`, a deadline, a response size cap and an hourly ceiling. Private and
local addresses are blocked. The body is text. It answers `{ status, body }`; check `status` before parsing.

```json
{ "capabilities": ["net.fetch"], "netHosts": ["api.example.com"] }
```

List exact host names. Each one appears on the consent screen, and a new host on an update asks the user again.

## Fetching images

`net.fetchAsset(url)` downloads an image from a `netHosts` host into the installer's own store and returns its
`assetId`. The host checks the bytes, not the server's content type, and caps size and dimensions. The guest never sees
the bytes. Show the asset in an `image` node or hand it to `character.ingestAsset`. It has its own ceiling, so covers
never starve `fetch`.

## Credentials

Never put a key or token in a plugin's source or ask the user to paste one into a surface. A plugin that needs a
credential belongs to the host's own provider and credential flow.
