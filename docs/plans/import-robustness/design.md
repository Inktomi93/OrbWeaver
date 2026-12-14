---
kind: plan
status: active
updated: 2026-11-20
rank: 7
---

# An import survives bad input and reports each failure

## Goal

One unreadable or oversized card, chat or file never fails a whole import, never leaves a half-made record, never blocks the event loop and always reaches the person with a reason they can act on.

## Shape

Work the open import findings: per-item failure handling, depth and size limits that refuse and do not overflow, lifecycle of cancelled and poisoned rows, and identity in the preview.

## Profile inventory

Every kind a SillyTavern profile holds, with its disposition here and the SillyTavern door that takes it back. The collector is `packages/server/src/domain/import/loader/collect.ts`; the waves that write each kind run in `packages/server/src/domain/import/loader/profile-directory.ts`. The SillyTavern cites are paths in the SillyTavern source tree. `tests/server/domain/import/persistence/import-preview-profiles.int.test.ts` proves, per preview kind, that a run writes the rows its preview names.

The folder layout is SillyTavern's `USER_DIRECTORY_TEMPLATE` (`src/constants.js`). Its folder door is the profile directory itself, read at server start.

| Kind | Profile path | Disposition | Import code | Proving test | SillyTavern door |
| - | - | - | - | - | - |
| Characters | `characters/*.png` | imported; a refused card is named with its reason | `collectCards` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview-profiles.int.test.ts` | `POST /api/characters/import` (`src/endpoints/characters.js`), `importCharacter` (`public/script.js`), drop target `processDroppedFiles` (`public/script.js`) |
| Character tags and extra books | `settings.json` `tag_map`, `world_info.charLore` | imported onto the card | `collectTags` in `loader/collect.ts`, `collectCharLore` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-profile-tags-and-books.int.test.ts` | the data folder only |
| Chats | `chats/<card>/*.jsonl` | imported under their card; a chat with no card makes a placeholder character | `collectChats` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview-profiles.int.test.ts` | `POST /api/chats/import` (`src/endpoints/chats.js`), `#chat_import_file` (`public/script.js`) |
| Groups and group chats | `groups/*.json`, `group chats/*.jsonl` | imported as group rooms; members resolve by card filename | `collectGroups` in `loader/collect.ts`, `collectGroupChats` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview-profiles.int.test.ts`, `tests/server/domain/import/persistence/import-preview-ownership.int.test.ts` | `POST /api/chats/group/import` (`src/endpoints/chats.js`), `importGroupChat` (`public/scripts/group-chats.js`); a group definition has no import door, only the data folder |
| Personas | `settings.json` `power_user.personas`, `User Avatars/` | imported; a namesake asks merge or keep | `collectPersonas` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview-profiles.int.test.ts`, `tests/server/domain/import/persistence/import-preview-persona-collisions.int.test.ts` | `onPersonasRestoreInput` (`public/scripts/personas.js`), avatars `POST /api/avatars/upload` (`src/endpoints/avatars.js`) |
| World info | `worlds/*.json` | imported; an entry at the top or bottom of the Author's Note or of the example messages imports into that seat and exports to its slot; an entry in the outlet slot has no seat here, is placed before the character, keeps its slot for the SillyTavern export and is named in the report | `collectWorlds` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview-profiles.int.test.ts` | `POST /api/worldinfo/import` (`src/endpoints/worldinfo.js`), `importWorldInfo` (`public/scripts/world-info.js`) |
| Chat-completion presets | `OpenAI Settings/*.json` | imported with their regex scripts; community presets keep their prompt order and scripts | `collectPresetDir` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview-profiles.int.test.ts`, `tests/server/domain/import/persistence/preset-identity-scripts.int.test.ts`, `tests/server/domain/import/persistence/st-preset-report.int.test.ts` | `onImportPresetClick` (`public/scripts/openai.js`) |
| Live chat-completion preset | `settings.json` `oai_settings` | imported as `OpenAI (active)` | `collectSettingsPreset` in `loader/collect.ts` | none: gap | the data folder only |
| Text-completion presets, instruct, context, system prompt and reasoning templates | `TextGen Settings/`, `NovelAI Settings/`, `KoboldAI Settings/`, `instruct/`, `context/`, `sysprompt/`, `reasoning/` | no home: Orbweaver does not use text completion; the report names each plane | `collectUnhandled` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview.int.test.ts` | master import `#af_master_import_file` (`public/scripts/preset-manager.js`), `POST /api/presets/save` (`src/endpoints/presets.js`) |
| Regex scripts, global | `settings.json` `extension_settings.regex` | imported as global scripts; a placement with no target is named | `collectGlobalRegexScripts` in `loader/collect.ts` | report only, `tests/server/domain/import/persistence/regex-scripts-every-door.int.test.ts`; landing: gap | `onRegexImportFileChange` (`public/scripts/extensions/regex/index.js`) |
| Regex scripts, card and preset | card `data.extensions.regex_scripts`, preset `extensions.regex_scripts` | imported with their card or preset | `packages/server/src/domain/import/substrate/card.ts` | `tests/server/domain/import/persistence/regex-scripts-every-door.int.test.ts` | inside the card or preset file |
| Regex presets and allowed-card lists | `extension_settings.regex_presets`, `character_allowed_regex` | no home: Orbweaver has no counterpart | none | none | the data folder only |
| Quick replies | `QuickReplies/` | no home: the buttons run SillyTavern scripts | `collectUnhandled` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview.int.test.ts` | `importQrSet` (`public/scripts/extensions/quick-reply/src/ui/SettingsUi.js`), `POST /api/quick-replies/save` (`src/endpoints/quick-replies.js`) |
| Data Bank, global and card | `user/files/*.txt`, `settings.json` `extension_settings.attachments`, `character_attachments` | imported under each scope; a switched-off file lands with no scope and is named; an unlisted file, a listed file the profile lacks, a non-text file and a file over the Data Bank limit are skipped and named | `collectDocuments` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-databank-gallery.int.test.ts` | `uploadFileAttachment` (`public/scripts/chats.js`), `POST /api/files/upload` (`src/endpoints/files.js`) |
| Data Bank, chat | chat header `chat_metadata.attachments` | imported attached to the room the transcript landed on | `collectDocuments` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-databank-gallery.int.test.ts` | inside the chat file |
| Character galleries | `user/images/<folder>/`, `extension_settings.gallery.folders` | imported into the gallery of each card the folder belongs to; a folder no card owns and a loose file are skipped and named | `collectGallery` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-databank-gallery.int.test.ts` | `POST /api/images/upload` (`src/endpoints/images.js`) |
| Backgrounds | `backgrounds/` | imported into the background library | `collectBackgrounds` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview-profiles.int.test.ts`, `tests/server/domain/import/persistence/st-background-types.int.test.ts` | `uploadBackground` (`public/scripts/backgrounds.js`), `POST /api/backgrounds/upload` (`src/endpoints/backgrounds.js`) |
| Themes | `themes/*.json` | imported; a key with no seat here is named | `collectThemes` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview-profiles.int.test.ts`, `tests/server/domain/import/persistence/st-theme-report.int.test.ts` | `importTheme` (`public/scripts/power-user.js`), `POST /api/themes/save` (`src/endpoints/themes.js`) |
| User settings, appearance | `settings.json` `power_user` | imported where an appearance setting has a seat; the rest is named | `collectAppearance` in `loader/collect.ts` | `tests/server/domain/import/persistence/st-power-user-appearance.int.test.ts` | `POST /api/settings/save` (`src/endpoints/settings.js`), the data folder only |
| User settings, other sections | `settings.json` | no home; the report names each section with its reason | `packages/contracts/src/import/index.ts` | `tests/server/domain/import/persistence/import-preview.int.test.ts` | the data folder only |
| Saved window layout | `movingUI/` | no home | `collectUnhandled` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview.int.test.ts` | `POST /api/moving-ui/save` (`src/endpoints/moving-ui.js`) |
| Extensions, extension assets | `extensions/`, `assets/` | no home: code and its media, not user data | `collectUnhandled` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview.int.test.ts` | `POST /api/extensions/install` (`src/endpoints/extensions.js`) |
| ComfyUI workflows | `user/workflows/` | no home: Orbweaver does not use ComfyUI | `collectUnhandled` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview.int.test.ts` | the data folder only |
| Search index, backups, thumbnails, cache, stats, log | `vectors/`, `backups/`, `thumbnails/`, `_cache/`, `stats.json`, `content.log`, `image-metadata.json` | no home: derived or install state that Orbweaver rebuilds | `collectUnhandled` in `loader/collect.ts` | `tests/server/domain/import/persistence/import-preview.int.test.ts` | none: SillyTavern rebuilds them |
| API keys | `secrets.json` | never uploaded, staged or imported | `packages/contracts/src/import/index.ts` | `tests/server/domain/import/persistence/import-profile-zip.int.test.ts` | none |

The reasons the report shows for each no-home kind live in `ST_PROFILE_UNHANDLED_REASONS` and `ST_SETTINGS_UNHANDLED_REASONS` in `packages/server/src/domain/import/substrate/index.ts`.

## Profile export

The library export door's `sillytavern` format writes the library as `data/default-user/` in the layout above. The plan is `packages/server/src/domain/export/verbs/export-st-profile.ts`. One generator yields each entry with a reader for its body, so the dry run and the zip walk the same entries and the client preview reads the dry run's report.

- The zip reads one body per entry as the response pulls it, and the dry run reads metadata and sizes only. A body gone by write time is named `unreadable`, and a body over the zip writer's entry cap is named `past-zip-limit`, in the zip's report, which can therefore name rows the dry run did not. Rows past the writer's entry count are named `past-zip-limit` by both. A refused entry never strands the hold: `packZip` finalizes its source on every error. An owner runs one export or dry run at a time; a second gets `ST_EXPORT_RUNNING_CODE`. `tests/server/domain/import/persistence/export-sillytavern-bounds.int.test.ts` holds the memory bound and the hold's release on every exit.

- A Data Bank file attached to a chat rides that chat's header. A library-only Data Bank file and a picture no character holds have no SillyTavern home and are named.

- `ST_EXPORT_DOORS` in `packages/contracts/src/import/st-export.ts` names the SillyTavern door for each import preview kind, so a new kind fails `tsc` until the export names its door.

- `ST_EXPORT_LEFT_REASONS` in the same file names why a row stays here. The report lists every such row.

- A world entry exports in SillyTavern's numeric slot with its depth and role, including a slot it was imported from that has no seat here. `tests/server/domain/import/persistence/export-sillytavern-world-position.int.test.ts` places each entry through a port of SillyTavern's placement.

- A group room exports as `groups/<id>.json` with its transcript in `group chats/`. A persona carries its own avatar; a persona with no image stays here.

- `tests/server/domain/import/persistence/export-sillytavern.int.test.ts` checks each file against a port of its SillyTavern door's validation and imports the tree back. `tests/server/domain/import/persistence/st-power-user-appearance.int.test.ts` checks the appearance round trip.

- `scripts/st-export-boot.ts` boots a scratch copy of a SillyTavern checkout on an export. It is a local tool, outside CI.

## Rejected

A whole-batch failure for one bad item. A refusal that arrives only in the server log.

## Coupled sites

The card import copy home and the import result contract.

## Test plan

Each case runs through the production import door with a planted bad item beside good ones.
