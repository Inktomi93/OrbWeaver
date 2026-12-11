// The backend every registered surface may ask for when mounted alone. Corpus-captured procedures answer by exact request
// input, so an uncaptured request fails the owning test; every other procedure is answered by the corpus root's own server.

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { AppearanceSettings } from "@orb/contracts/settings/appearance";
import type { ConfigGroupId } from "@orb/contracts/settings-catalog";
import type { ServedHold, TrpcRecorder } from "@orb/testkit/ct";
import { createShellAmbientReads, defineTrpcRoutes, routeTrpc, serveCorpusProcedures, trpcHold } from "@orb/testkit/ct";
import type { CorpusPlayback } from "@orb/testkit/iso";
import { createCorpusReadResponder } from "@orb/testkit/iso";
import type { createCorpusHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";

/**
 * Every read the corpus never captured, plus presets, connections and the build identity: the server answers each for the
 * request the surface sends, so a preset the surface opens is in its list.
 */
const SERVED = [
  "buddy.status",
  "buddy.hatchModels",
  "buddy.companion",
  "buddy.grants",
  "buddy.context",
  "character.list",
  "character.count",
  "chat.listChats",
  "chat.countChats",
  "databank.list",
  "rosterPreset.list",
  "rosterPreset.count",
  "worldInfo.countBooks",
  "regex.countScripts",
  "wordLists.count",
  "wordLists.list",
  "automation.getOwnerBudgets",
  "imagery.readProvenance",
  "assets.listOwned",
  "plugin.getSurfaceState",
  "preset.list",
  "preset.get",
  "preset.listUsage",
  "preset.resolveEffective",
  "connection.list",
  "connection.listBindings",
  "connection.resolveChatCapability",
  "connection.providersAvailable",
  "settings.getVersion",
  "settings.listGlobalSettings",
  "settings.getAppSettingsWithOverrides",
  "share.signInMode",
  "share.status",
  "discovery.home",
  "discovery.catalog",
  "discovery.topKeywords",
  "discovery.unusedCharacters",
  "discovery.modelRouting",
  "discovery.visualArchetypes",
  "discovery.forgottenGems",
  "discovery.browseCharacters",
  "discovery.characterFacets",
  "discovery.archetypes",
  "discovery.themeDrift",
  "databank.listGlobal",
  "plugin.list",
  "plugin.listDistributed",
  "plugin.listSurfaces",
  "regex.listScripts",
  "regex.listUnattached",
  "worldInfo.listBooksWithUsage",
  "refinery.listSessions",
  "workloads.list",
  "workloads.listSchedules",
  "credentials.list",
  "admin.listUsers",
  "connection.adminProviders",
  "automation.listOwnerRules",
  "notifications.markAllRead",
] as const;

interface SurfaceReadScenario {
  readonly hold?: { readonly path: (typeof SERVED)[number]; readonly gate: ServedHold };
  readonly pluginDialog?: NonNullable<CorpusPlayback["pluginLibrary"]>["ownerActive"];
  /** Appearance written to the viewer through the root's own settings verb, so the shell reads it back from production and writes it to the root. */
  readonly appearance?: Partial<AppearanceSettings>;
}

/**
 * The audits judge the default media: motion running, and every feature the browser models at `no-preference`, so a case
 * that emulates one cannot leak it into the next.
 */
const AUDIT_MEDIA = { reducedMotion: "no-preference", colorScheme: "no-preference", forcedColors: "none", contrast: "no-preference" } as const;

/** Route the selected viewer's surface reads through its owning corpus root or exact captured responses. */
export async function routeSurfaceReads(
  page: Page,
  corpus: CorpusPlayback,
  root: Awaited<ReturnType<typeof createCorpusHarness>>,
  scenario: SurfaceReadScenario = {},
): Promise<TrpcRecorder> {
  const { appearance, pluginDialog } = scenario;
  // The audits run with motion on: the Den's sprite is a rendered subject, not an obstacle. `settleDom` reads the
  // sprite's own frame step as its animation signal, so a moving pet, cocoon or spinner never holds the page open.
  await page.emulateMedia(AUDIT_MEDIA);
  const caller = await root.internalCallerFor(root.ownerId);
  if (appearance !== undefined) {
    await caller.settings.updateUserSettingsSection({ section: "appearance", patch: appearance });
  }
  await page.route("**/api/auth/config", async (route) => {
    const response = await root.http.request("/api/auth/config");
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  const { reads } = corpus;
  const spaceHold = trpcHold<"search.spaceStatus">();
  const routes = defineTrpcRoutes({
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, SERVED),
    "sessions.me": createCorpusReadResponder("sessions.me", root.ownerId, reads["sessions.me"]),
    "settings.listThemes": createCorpusReadResponder("settings.listThemes", root.ownerId, reads["settings.listThemes"]),
    ...(appearance === undefined ? {} : serveCorpusProcedures(caller, ["settings.getUserSettings"])),
    "search.spaceStatus": () => spaceHold,
    ...(pluginDialog === undefined
      ? {}
      : {
          "plugin.list": createCorpusReadResponder("plugin.list", root.ownerId, [pluginDialog.reads.plugins]),
          "plugin.listSurfaces": createCorpusReadResponder("plugin.listSurfaces", root.ownerId, [pluginDialog.reads.surfaces]),
          "plugin.listBundleAssets": createCorpusReadResponder("plugin.listBundleAssets", root.ownerId, [pluginDialog.reads.assets]),
        }),
    ...(scenario.hold === undefined ? {} : serveCorpusProcedures(caller, [scenario.hold.path], () => scenario.hold?.gate)),
  });
  return routeTrpc(page, routes);
}

/**
 * The Familiar settings group shows only to a viewer whose familiar is hatched, and its census witnesses are that familiar's
 * switches. Hatch the root's owner through the production verbs for that one group and take the familiar and its model down
 * after, so the other audits on the shared root still meet the unhatched owner the Den's hatch offer is judged against.
 */
export async function hatchFamiliarFor(root: Awaited<ReturnType<typeof createCorpusHarness>>, group: ConfigGroupId): Promise<AsyncDisposable | undefined> {
  if (group !== "buddy") {
    return undefined;
  }
  const caller = await root.internalCallerFor(root.ownerId);
  const model = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: "Familiar model",
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  await caller.buddy.hatch({ grants: [], connectionId: model.id });
  return {
    [Symbol.asyncDispose]: async (): Promise<void> => {
      await caller.buddy.delete();
      await caller.connection.remove({ connectionId: model.id });
    },
  };
}
