---
name: content
description: Lore books, assets, semantic search, the databank, characters, image generation and quiet model calls.
covers: PluginWorldEntryUpsert, PluginWorldBookView, PluginWorldEntryView, PluginAssetView, PluginSearchHit, PluginQuietSchema, PluginQuietOptions, GenerateImageActionFields, GenerateImageActionArgs
---

# Content

Every read here is scoped to the installer. A foreign or missing id answers like an empty one, so a plugin can never
learn whether someone else's item exists.

## Lore books

- `worldInfo.listBooks(chat)` returns the `PluginWorldBookView` books attached to the room.
- `worldInfo.listEntries(chat, bookId)` returns `PluginWorldEntryView` entries: `keys`, `content`, `enabled`.
- `worldInfo.upsertEntry(chat, entry)` writes a `PluginWorldEntryUpsert` into an attached book. `entryKey` makes it
  idempotent: the same key updates the entry. `position` picks the seat it is injected at. Without host authority it
  becomes a confirm card.

## Assets

`assets.read(assetId)` returns a `PluginAssetView` for an asset in the installer's own store: `mime`, `sizeBytes` and
`dataBase64`. A large asset returns `dataBase64: null`, never a truncated read. A foreign id answers `null`.

## Search and the databank

- `search.documents(queryText, { limit })` returns ranked `PluginSearchHit` chunks from the installer's own indexed
  documents. The query may reach a hosted embedding provider, so it has an hourly ceiling.
- `databank.ingest({ name, text })` adds a document the installer owns; it is indexed and deduplicated by content.

## Characters

- `character.ingest(card)` imports a V2 or V3 card from JSON. `created: false` means the same card was already there.
- `character.ingestAsset(assetId)` imports a PNG card, art included, from an asset such as one `net.fetchAsset`
  returned.
- `character.setCardData`, `getCardData` and `findCardData` keep the plugin's own blob on the installer's characters.
  The blob travels with the card on export and import.

## Images

`imagery.generatePicture(chat, args)` takes `GenerateImageActionArgs`. State every required field of
`GenerateImageActionFields`: `n`, `useAvatarReference`, `reuse`, `quiet`. `mode: "free"` needs a `prompt`.
`quiet: false` posts the picture to the room; `true` returns only its `assetId`. It spends.

## Quiet model calls

`llm.quiet(prompt, options)` runs one bounded generation on the installer's connection and returns a string. It writes
nothing to the room and it spends.

- `options.schema` is a `PluginQuietSchema`: a name, a description and a JSON Schema. The answer is JSON as text. Parse
  it, then check the values; a schema constrains shape, not sense.
- `options.imageAssetIds` passes the installer's own images to a vision model. A text-only model ignores them.
- A failure rejects with a `PluginLlmFailure` (load `errors-and-limits`).
