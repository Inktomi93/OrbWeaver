---
kind: law
status: active
updated: 2026-09-29
---

# Plugin system

Plugins are installed per user and run only with that user's grants. [D147](../adr/0147-a-plugin-is-user-scoped-anyone-installs-one.md) owns installation authority. [D46](../adr/0046-scripting-variables-live-on-two-planes.md) owns the QuickJS guest boundary.

## Author and install path

The installable unit is an admitted bundle, not a source repository. `packages/contracts/src/plugin/manifest.ts` owns its manifest and entry limits. `packages/server/src/domain/plugin/substrate/manifest.ts` validates the bundle. The install verbs store admitted bytes and the plugin's owner-scoped asset links. They do not run repository build commands.

The author guide is `packages/showcase-plugins/bundles/README.md`. Showcase TypeScript is checked against the public `packages/plugin-sdk/` declarations and packed by `packages/plugin-toolchain/`. The tracked package contains source, manifests, assets, and prose. The release build creates ignored, atomic installable zips under `packages/showcase-plugins/dist/bundles/`; the server reads only those zips and never loads the compiler. [D266](../adr/0266-plugin-build-artifact-boundary.md) owns that boundary.

Third-party Git repositories author TypeScript under `src/` and commit deterministic built entry files beside the root manifest. Their trusted CI refuses missing, stale, or obsolete generated JavaScript. Git-backed installation fetches those built root entries through the live bundle validator and consent path while the server is running; the application never compiles fetched TypeScript or runs repository scripts. Zip upload and bundle-URL sources remain valid prebuilt forms. The SDK and toolchain themselves ship as deterministic tarballs on a versioned public GitHub Release so locked author projects can install them anonymously without a package-registry credential.

The bundle may come from a browser zip or folder upload, a bundle URL, or a Git repository. A server directory is not an install source. Each source must pass the same admission and consent path. [D280](../adr/0280-plugin-supported-install-sources.md) rules those install sources. A repository name does not set plugin identity: the admitted manifest does.

An owner shares an installed plugin's stored bundle through `GET /api/plugin-bundle/:pluginId` (`packages/server/src/entry/http/plugin-bundle.ts`) and no other channel. [D147](../adr/0147-a-plugin-is-user-scoped-anyone-installs-one.md) scopes it to the owner, so any other caller and any unknown or malformed id read the same empty 404, which `tests/server/entry/http/plugin-bundle.int.test.ts` drives.

## Author support map

`scripts/generate-plugin-author-support.ts` derives the toolchain's support map from executable contract tuples and maps. `packages/plugin-toolchain/src/support.generated.ts` ships without application imports, so standalone authors need no Orbweaver checkout. Runtime facts without a contract owner live in `packages/plugin-toolchain/src/support-model.ts`.

`orb-plugin pack` validates `manifest.json` and each registration through the schemas in `@orb/contracts/plugin`, never copies of them, and refuses a `uiEntry` with no authored `ui.ts`. `scripts/release-plugin-authoring.ts` bundles those schemas into the toolchain tarball. It builds the bundle twice and refuses differing bytes or any import that is not a declared dependency, so a clean install outside the checkout runs it. The tarball ships declarations for the programmatic entry, with no workspace import in them.

Generate an author guide with `orb-plugin support --write <path>`. Check it with `orb-plugin support --check <path>`; missing or stale output fails without rewriting. Template guides link to that generated guide rather than copying capability, hook, surface, or placement lists. SDK declarations remain separate from runtime support data.

## Execution planes

| Plane | Entry and authority | UI access |
| - | - | - |
| Server guest | `main.js` runs in QuickJS through `packages/server/src/infra/plugin-host/` and the granted host membrane. | Registers host-rendered surfaces and commands. |
| Browser guest | Optional `ui.js` runs in a QuickJS worker through `packages/client/src/features/plugin/lib/ui-guest/`. | Returns scripted house surface data; it has no DOM. |
| Isolated frame | A consented frame receives a bounded message bridge through `packages/contracts/src/plugin/frame.ts`. | Owns pixels inside its frame, not application chrome. |

`packages/contracts/src/plugin/host-v1.ts` and `packages/contracts/src/plugin/ui.ts` own the guest API and surface vocabulary. The host checks grants on effects and validates data crossing each boundary. Background plugin code cannot insert prose into chat canon; [D188](../adr/0188-background-automation-and-plugins-never-write-a-message.md) owns that rule.

## Placement and assets

The host owns application chrome. Plugin commands reach the command palette and slash flow. [D267](../adr/0267-plugin-ui-placement-boundary.md) rules the typed placement boundary for other host chrome. A command may also request a target from `PLUGIN_COMMAND_PLACEMENT_TARGETS` in `packages/contracts/src/plugin/ui.ts`: the composer action menu, the composer media menu or the top bar. A command with no placement has no menu or top bar control, and the palette and slash flow keep it reachable. The plugin supplies only a bounded label and a curated icon. The host draws attribution, ordering, pending and error states in `packages/client/src/features/plugin/components/plugin-composer-placements.tsx` and `packages/client/src/features/plugin/components/plugin-topbar-commands.tsx`, and every entry runs through the shared command runner.

House surfaces resolve admitted bundle images through owner-scoped asset links. An isolated frame reads its plugin's installed images through its own frame handle at `GET /api/plugin-frame/:id/asset`, which checks owner, plugin, asset, size and revocation on every request (`packages/server/src/entry/http/plugin-frame.ts`). Guest isolation alone does not authorize a browser asset request.

The `chat-flank` authoring anchor places ordinary panels in the chat Context pane's Plugins tab. Each panel collapses independently without unmounting its content. The viewer can select individual panels for the sidecar through `profile.sidecarChatPluginSurfaces`; unselected sidecars reserve no space or collapse control. Touch devices open explicitly selected sidecar panels in a sheet. Context retains controls to return sidecar panels and restore hidden panels. The host partitions registrations before reading published state, so a panel never mounts in both places.

## Change checks

Update the public contract, guest validation, host adapter, and SDK mirror together when a capability changes. Test both grant and refusal through the real guest. Add a placement only with a host mount and rendered keyboard and mobile tests. Test a new install source through the shared bundle validator, consent path, and owner boundary. The plugin path rule in `.claude/rules/plugins.md` names the additional local controls.
