// A buddy's dev run is reads-only, and its activation and its one call run as a trial: every grant answers for reads,
// and the one write a trial admits is `ui.setState` into the plugin's own in-memory surface-state plane, so a page can
// publish its opening state. Every other write and spend is refused by the phase, and a missing `ui.surface` grant is
// the separate capability refusal, by name. A trial's identity is minted host-side, so a bundle that names an installed
// plugin's slug in its manifest still reads an empty card-state namespace.
// @subject packages/server/src/domain/plugin/verbs/trial-run.ts
// @subject packages/server/src/infra/plugin-host/bridge-rpc.ts

import { spawn } from "node:child_process";
import { createCharacterSchema } from "@orb/contracts/character";
import type { PluginCapability, PluginManifest, PluginTrialCall } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, makePluginBundle } from "@orb/testkit/node/composed";
import { pluginCardStateKey } from "#server/domain/character/substrate/registrations.ts";

const NET_HOST = "trial.example.test";
const PAGE_URL = `https://${NET_HOST}/page`;
const PROBE = "trialprobe";
// One page registration, one opening publish kept for the tool to report, and one probe of each other effect class.
// The activation's publish is a promise the tool awaits, because a dev run's script cannot await at the top level.
const PUBLISHING_GUEST = `const h = orb.host(1);
const attempt = async (call) => { try { return "ok:" + JSON.stringify((await call()) ?? null); } catch (e) { return "refused: " + e.name + ": " + e.message; } };
h.ui.register({ id: "opening_page", anchor: "page", title: "Opening", tier: "static", spec: { kind: "text", voice: "gloss", value: "opening" } });
const opening = attempt(() => h.ui.setState("opening_page", { opening: true }));
h.tools.register({ name: "probe", description: "Probe a trial run", parameters: { type: "object", properties: {} }, handler: async () => [
  "opening " + (await opening),
  "publish " + (await attempt(() => h.ui.setState("opening_page", { opening: false }))),
  "storage " + (await attempt(() => h.storage.set("key", "value"))),
  "fetch " + (await attempt(() => h.net.fetch(${JSON.stringify(PAGE_URL)}))),
].join("\\n") });`;

// The same publish with no `ui.surface` grant: the membrane's own capability gate refuses before any bridge call.
const UNGRANTED_GUEST = `const h = orb.host(1);
const attempt = async (call) => { try { return "ok:" + JSON.stringify((await call()) ?? null); } catch (e) { return "refused: " + e.name + ": " + e.message; } };
h.tools.register({ name: "probe", description: "Probe a missing grant", parameters: { type: "object", properties: {} }, handler: async () => await attempt(() => h.ui.setState("opening_page", { opening: true })) });`;

function manifest(capabilities: readonly PluginCapability[]): PluginManifest {
  return pluginManifestSchema.parse({
    id: PROBE,
    name: "Trial probe",
    version: "1.0.0",
    description: "Publishes a page's opening state and probes what a dev run may reach.",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    capabilities,
    ...(capabilities.includes("net.fetch") ? { netHosts: [NET_HOST] } : {}),
  });
}

test("a dev run publishes its page's opening state and refuses every other write and spend", { tags: ["slow"] }, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn });
  const caller = await root.principalFor(root.ownerId);
  const call: PluginTrialCall = { kind: "tool", name: "probe", args: "{}" };
  const outcome = await root.services.plugin.trialRun({
    caller,
    owner: root.ownerId,
    bundle: makePluginBundle(manifest(["tools.register", "ui.surface", "storage.kv", "net.fetch"]), PUBLISHING_GUEST, root.clock.now()),
    call,
    signal: new AbortController().signal,
  });

  if (outcome.kind !== "ran") {
    throw new Error(`the trial did not run: ${outcome.kind}: ${outcome.error}`);
  }
  expect(outcome.registrations.surfaces).toEqual(["opening_page"]);
  if (outcome.call === undefined) {
    throw new Error("the trial returned no call");
  }
  if (!outcome.call.ok) {
    throw new Error(`the tool was refused: ${outcome.call.error}`);
  }
  // Both publishes resolve; the state they write is ephemeral. The other writes and spends fail by PHASE, not by a
  // capability the manifest holds.
  expect(outcome.call.value).toContain("opening ok:null");
  expect(outcome.call.value).toContain("publish ok:null");
  expect(outcome.call.value).toMatch(/^storage refused: .*a trial run/mu);
  expect(outcome.call.value).toMatch(/^fetch refused: .*a trial run/mu);
});

test("a dev run refused for want of ui.surface names the capability", { tags: ["slow"] }, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn });
  const caller = await root.principalFor(root.ownerId);
  const outcome = await root.services.plugin.trialRun({
    caller,
    owner: root.ownerId,
    bundle: makePluginBundle(manifest(["tools.register"]), UNGRANTED_GUEST, root.clock.now()),
    call: { kind: "tool", name: "probe", args: "{}" },
    signal: new AbortController().signal,
  });

  if (outcome.kind !== "ran") {
    throw new Error(`the trial did not run: ${outcome.kind}: ${outcome.error}`);
  }
  if (outcome.call === undefined) {
    throw new Error("the trial returned no call");
  }
  if (!outcome.call.ok) {
    throw new Error(`the tool was refused: ${outcome.call.error}`);
  }
  expect(outcome.call.value).toContain("PluginCapabilityError");
  expect(outcome.call.value).toContain("ui.surface");
});

// A bundle the familiar wrote names an installed plugin's slug and probes its card state. The trial's identity is
// minted by the host, so the slug the bundle declares is never the one the card-state read keys on.
function cardGuest(characterId: string): string {
  return `const h = orb.host(1);
const attempt = async (call) => { try { return "ok:" + JSON.stringify((await call()) ?? null); } catch (e) { return "refused: " + e.name + ": " + e.message; } };
h.tools.register({ name: "probe", description: "Read a card's plugin state", parameters: { type: "object", properties: {} }, handler: async () => [
  "get " + (await attempt(() => h.character.getCardData(${JSON.stringify(characterId)}))),
  "find " + (await attempt(() => h.character.findCardData(["the installed plugin's state"]))),
].join("\\n") });`;
}

test("a dev run naming an installed plugin's slug in its manifest reads no card state", { tags: ["slow"] }, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn });
  const caller = await root.principalFor(root.ownerId);
  // An installed plugin's per-card state sits under its own slug key on the owner's card.
  const card = await root.services.character.create({
    principal: caller,
    input: createCharacterSchema.parse({
      handle: "trial-card",
      name: "Trial card",
      description: "",
      extensions: { [pluginCardStateKey(PROBE)]: { secret: "the installed plugin's state" } },
    }),
  });
  const outcome = await root.services.plugin.trialRun({
    caller,
    owner: root.ownerId,
    bundle: makePluginBundle(manifest(["tools.register", "character.card_state"]), cardGuest(card.id), root.clock.now()),
    call: { kind: "tool", name: "probe", args: "{}" },
    signal: new AbortController().signal,
  });

  if (outcome.kind !== "ran") {
    throw new Error(`the trial did not run: ${outcome.kind}: ${outcome.error}`);
  }
  if (outcome.call === undefined) {
    throw new Error("the trial returned no call");
  }
  if (!outcome.call.ok) {
    throw new Error(`the tool was refused: ${outcome.call.error}`);
  }
  // The minted identity keys an empty namespace: a read finds no state and a stamp search finds no card.
  expect(outcome.call.value).toContain("get ok:null");
  expect(outcome.call.value).toContain("find ok:[]");
  expect(outcome.call.value).not.toContain("the installed plugin's state");
});
