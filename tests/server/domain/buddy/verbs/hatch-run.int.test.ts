// @subject packages/server/src/domain/buddy/verbs/hatch-run.ts
// @subject packages/server/src/domain/buddy/persistence/hatch.ts
// The draw-your-own hatch run through the composed root and the tRPC door, with the image model scripted at its HTTP
// edge: the canonical image answers the generation, and each row answers an edit with poses drawn in code on the key
// the edit's own source picture carries. Approval is the server's, a failed row is redrawn alone, and the packed sheet
// joins the drawings and dresses the familiar.

import { spawn } from "node:child_process";
import type { BuddyHatchFireRecord, BuddyOwnSheetRow } from "@orb/contracts/buddy";
import { BUDDY_HATCH_MIRRORS, BUDDY_OWN_PET_PACK, BUDDY_OWN_SHEET_ATLAS } from "@orb/contracts/buddy";
import { builtinProvider, CUSTOM_OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { finiteReplies, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  makeAssetBytes,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import sharp from "sharp";
import { vi } from "vitest";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { buddyModel } from "../buddy-model.ts";
import type { HatchCaller } from "../hatch-run-harness.ts";
import { DRAWN_ROWS, drawer, drawWholeRun, MIRRORED_ROW, switchOn } from "../hatch-run-harness.ts";
import type { RowReply } from "../hatch-wire.ts";
import { hatchWire, LOCK, LOCK_DRAFT_REPLIES, PAINTED } from "../hatch-wire.ts";

const SLOW = { tags: ["slow" as const], timeout: 600_000 };

const refused = (code: string): { readonly cause: { readonly code: string } } => ({ cause: { code } });

test("no row is drawn before the canonical image is approved, and a redrawn canonical takes its approval and rows with it", SLOW, async () => {
  using plan = finiteReplies<RowReply>("rows", [{ row: "idle" }]);
  const wire = hatchWire(plan);
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await switchOn(root);
  const { caller } = await drawer(root);
  const { caller: other } = await drawer(root);

  await expect(caller.buddy.hatchRun()).resolves.toBeNull();
  const started = await caller.buddy.startHatch({ lock: LOCK, symmetric: true });
  // The canonical image, then every row but the one a symmetric design mirrors.
  expect(started).toMatchObject({ lock: LOCK, canonical: null, callsOwed: 1 + DRAWN_ROWS.length });
  await expect(caller.buddy.drawHatchRow({ row: "idle" })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchNotApproved));

  const drawn = await caller.buddy.drawHatchCanonical();
  const first = drawn.canonical?.assetId;
  expect(drawn.canonical).toMatchObject({ approved: false });
  await expect(caller.buddy.drawHatchRow({ row: "idle" })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchNotApproved));
  // Another user has no run, so the caller's canonical image is nothing they can approve.
  await expect(other.buddy.hatchRun()).resolves.toBeNull();
  if (first === undefined) {
    throw new Error("the canonical image was not drawn");
  }
  await expect(other.buddy.approveHatchCanonical({ canonicalAssetId: first })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchNoRun));
  expect(wire.edits).toStrictEqual([]);

  const approved = await caller.buddy.approveHatchCanonical({ canonicalAssetId: first });
  expect(approved).toMatchObject({ canonical: { assetId: first, approved: true }, callsOwed: DRAWN_ROWS.length });
  await caller.buddy.drawHatchRow({ row: "idle" });
  await expect(caller.buddy.hatchRun()).resolves.toMatchObject({ rows: { idle: { kind: "drawn" } } });

  // A new canonical image is a new pet: the old approval and the row drawn from it go, and the old one is stale.
  const redrawn = await caller.buddy.drawHatchCanonical();
  expect(present(redrawn.canonical).assetId).not.toBe(first);
  expect(redrawn).toMatchObject({ canonical: { approved: false }, rows: { idle: { kind: "missing" } }, callsOwed: 1 + DRAWN_ROWS.length });
  await expect(caller.buddy.approveHatchCanonical({ canonicalAssetId: first })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchStale));
  await expect(caller.buddy.drawHatchRow({ row: "idle" })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchNotApproved));
  expect(wire.edits).toStrictEqual(["idle"]);
});

test("a run packs to one sheet the familiar wears, and a failed row is redrawn alone before it packs", SLOW, async () => {
  using plan = finiteReplies<RowReply>("rows", [
    ...DRAWN_ROWS.map((row): RowReply => (row === "waving" ? { row, background: PAINTED } : { row })),
    { row: "waving" },
  ]);
  const wire = hatchWire(plan);
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await switchOn(root);
  const { caller, principal } = await drawer(root);
  await caller.buddy.startHatch({ lock: LOCK, symmetric: true });
  const canonical = (await caller.buddy.drawHatchCanonical()).canonical?.assetId;
  if (canonical === undefined) {
    throw new Error("the canonical image was not drawn");
  }
  await caller.buddy.approveHatchCanonical({ canonicalAssetId: canonical });

  // The mirror needs its counterpart drawn first.
  await expect(caller.buddy.mirrorHatchRow({ row: MIRRORED_ROW })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchNoMirror));
  const draws = new Map<BuddyOwnSheetRow, Awaited<ReturnType<HatchCaller["buddy"]["drawHatchRow"]>>>();
  for (const row of DRAWN_ROWS) {
    draws.set(row, await caller.buddy.drawHatchRow({ row }));
  }
  // The painted sheet is named at its own draw; a clean one names no error.
  expect(draws.get("waving")?.problems).toContain("background-kept");
  expect(present(draws.get("idle")).problems).not.toContain("background-kept");
  await expect(caller.buddy.packHatch()).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchIncomplete));
  const mirrored = await caller.buddy.mirrorHatchRow({ row: MIRRORED_ROW });
  expect(mirrored).toMatchObject({ rows: { [MIRRORED_ROW]: { kind: "mirrored", from: BUDDY_HATCH_MIRRORS[MIRRORED_ROW] } }, callsOwed: 0 });

  const failed = await caller.buddy.packHatch();
  expect(failed).toStrictEqual({ packed: false, problems: [{ row: "waving", problem: "background-kept" }] });
  await expect(caller.buddy.drawnPets()).resolves.toStrictEqual([]);

  // The redraw spends one call, on that row, and every other row keeps its sheet.
  const before = await caller.buddy.hatchRun();
  const again = await caller.buddy.drawHatchRow({ row: "waving" });
  expect(again.problems).not.toContain("background-kept");
  const after = await caller.buddy.hatchRun();
  expect(wire.edits).toStrictEqual([...DRAWN_ROWS, "waving"]);
  expect(after?.rows.waving).toStrictEqual({ kind: "drawn", sheetAssetId: again.sheetAssetId });
  expect({ ...after?.rows, waving: null }).toStrictEqual({ ...before?.rows, waving: null });
  expect(wire.generations).toHaveLength(1);

  const packed = await caller.buddy.packHatch();
  if (!packed.packed) {
    throw new Error(`the run did not pack: ${JSON.stringify(packed.problems)}`);
  }
  expect(packed.pet.pack).toBe(BUDDY_OWN_PET_PACK);
  await expect(caller.buddy.drawnPets()).resolves.toStrictEqual([{ ...packed.pet, number: 1 }]);
  // The packed sheet is the atlas the Den plays.
  const sheet = await root.services.assets.readOwnedAssetBytes(principal, packed.pet.sheetAssetId);
  expect(sheet.mime).toBe("image/png");
  const { width, height } = await sharp(Buffer.from(sheet.bytes)).metadata();
  expect([width, height]).toStrictEqual([BUDDY_OWN_SHEET_ATLAS.width, BUDDY_OWN_SHEET_ATLAS.height]);

  // The hatch form takes the packed sheet, and the familiar wears it.
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller), pet: packed.pet });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: packed.pet });
});

test("a canonical image redrawn while a row is being drawn leaves that row unwritten, and the run asks for approval again", SLOW, async () => {
  // The user redraws the canonical image while the model is still drawing the resting row.
  const late: { redraw?: () => Promise<unknown> } = {};
  using plan = finiteReplies<RowReply>("rows", [{ row: "idle", meanwhile: () => present(late.redraw)() }, { row: "idle" }]);
  const wire = hatchWire(plan);
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await switchOn(root);
  const { caller } = await drawer(root);
  await caller.buddy.startHatch({ lock: LOCK, symmetric: false });
  const first = present((await caller.buddy.drawHatchCanonical()).canonical).assetId;
  await caller.buddy.approveHatchCanonical({ canonicalAssetId: first });
  late.redraw = (): Promise<unknown> => caller.buddy.drawHatchCanonical();

  await expect(caller.buddy.drawHatchRow({ row: "idle" })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchStale));
  const after = await caller.buddy.hatchRun();
  expect(present(after?.canonical).assetId).not.toBe(first);
  expect(after).toMatchObject({ canonical: { approved: false }, rows: { idle: { kind: "missing" } } });

  // Positive control: approved again, the same row lands.
  await caller.buddy.approveHatchCanonical({ canonicalAssetId: present(after?.canonical).assetId });
  await caller.buddy.drawHatchRow({ row: "idle" });
  await expect(caller.buddy.hatchRun()).resolves.toMatchObject({ rows: { idle: { kind: "drawn" } } });
  expect(wire.edits).toStrictEqual(["idle", "idle"]);
});

test("every hatch run door refuses by name while the instance switch is off, and a refused start writes no run", async () => {
  using plan = finiteReplies<RowReply>("rows", []);
  const wire = hatchWire(plan);
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  const { caller } = await drawer(root);
  const owner = await root.internalCallerFor(root.ownerId);
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  const off = refused(BUDDY_OP_CODES.disabled);
  await expect(caller.buddy.hatchRun()).rejects.toMatchObject(off);
  await expect(caller.buddy.draftHatchLock({ brief: "a green owl with a lantern" })).rejects.toMatchObject(off);
  await expect(caller.buddy.drawHatchCanonical()).rejects.toMatchObject(off);
  await expect(caller.buddy.startHatch({ lock: LOCK, symmetric: true })).rejects.toMatchObject(off);
  // The start is judged before its write: switched on again, the caller still owns no run.
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  await expect(caller.buddy.hatchRun()).resolves.toBeNull();
});

test("a mirror row the user draws is drawn, never mirrored", SLOW, async () => {
  using plan = finiteReplies<RowReply>("rows", [{ row: MIRRORED_ROW }]);
  const wire = hatchWire(plan);
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await switchOn(root);
  const { caller } = await drawer(root);
  await caller.buddy.startHatch({ lock: LOCK, symmetric: true });
  const canonical = present((await caller.buddy.drawHatchCanonical()).canonical).assetId;
  await caller.buddy.approveHatchCanonical({ canonicalAssetId: canonical });
  const drawn = await caller.buddy.drawHatchRow({ row: MIRRORED_ROW });
  // The row is a mirror's source, but a picture of its own is what the run holds for it.
  await expect(caller.buddy.hatchRun()).resolves.toMatchObject({ rows: { [MIRRORED_ROW]: { kind: "drawn", sheetAssetId: drawn.sheetAssetId } } });
});

test("a pack into a familiar that already hatched dresses it at once", SLOW, async () => {
  using plan = finiteReplies<RowReply>(
    "rows",
    DRAWN_ROWS.map((row): RowReply => ({ row })),
  );
  const wire = hatchWire(plan);
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await switchOn(root);
  const { caller } = await drawer(root);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  await caller.buddy.startHatch({ lock: LOCK, symmetric: true });
  await drawWholeRun(caller);
  const packed = await caller.buddy.packHatch();
  if (!packed.packed) {
    throw new Error(`the run did not pack: ${JSON.stringify(packed.problems)}`);
  }
  await expect(caller.buddy.companion()).resolves.toMatchObject({ pet: packed.pet });
});

test("a reply that is no lock is refused as no draft, never as a provider fault", SLOW, async () => {
  using plan = finiteReplies<RowReply>("rows", []);
  const wire = hatchWire(plan, new Map([["buddy_hatch_lock", "no lock here"]]));
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await switchOn(root);
  const { caller, principal } = await drawer(root);
  const text = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, output: { structured: ["schema"] } },
      server: { detectServer: false },
    },
  });
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: text.id });
  await expect(caller.buddy.draftHatchLock({ brief: "a green owl with a lantern" })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchNoDraft));
});

test("the four lines are drafted on the caller's own structured model, and without one the draft is refused", SLOW, async () => {
  using plan = finiteReplies<RowReply>("rows", []);
  // The wire keys by the literal name the product must put on the format: a renamed constant finds no reply.
  let request = "";
  const wire = hatchWire(plan, new Map([["buddy_hatch_lock", JSON.stringify(LOCK)]]), (body) => {
    request = body;
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await switchOn(root);
  const { caller, principal } = await drawer(root);
  const brief = "a green owl with a lantern";
  await expect(caller.buddy.draftHatchLock({ brief })).rejects.toMatchObject(refused(BUDDY_OP_CODES.hatchNoDraft));

  const text = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, output: { structured: ["schema"] } },
      server: { detectServer: false },
    },
  });
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: text.id });
  await expect(caller.buddy.draftHatchLock({ brief })).resolves.toStrictEqual(LOCK);
  // The wire's format name is the literal, and the prompt carries each of the four lines.
  expect(request).toContain('"buddy_hatch_lock"');
  for (const line of [
    "You write the identity lock for a small animated desktop pet",
    "never personality words, which an image model draws literally",
    "identity: species or body type, colours, markings, and countable features",
    "expression: what the eyelids, pupils and mouth do",
    "style: the medium (pixel art, flat vector, painted)",
    "view: the camera angle and how the body faces it",
  ]) {
    expect(request).toContain(line);
  }
  // Drafting starts nothing: the user still approves the lines.
  await expect(caller.buddy.hatchRun()).resolves.toBeNull();
});

test("a lock drafted on a metered model is charged to the spend ledger", SLOW, async () => {
  // A metered hosted row reports the call's cost on its terminal frame: the openrouter wire reads it as the call's money.
  const usage = { promptTokens: 1000, completionTokens: 100, costUsd: 0.25 };
  const hosted = builtinProvider(OPENROUTER_PROVIDER_ID)?.baseUrl ?? "";
  const provider = createCorpusProviderExecution({
    baseUrl: hosted,
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: LOCK_DRAFT_REPLIES,
    images: [],
    usage,
  });
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    providerFetch: provider.execute,
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    // The hosted row's own origin resolves to the loopback peer this root's fetch script answers for.
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  await switchOn(root);
  const { caller, principal } = await drawer(root);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: "controlled-buddy-key" });
  const structured = await root.services.connection.create({
    principal,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, output: { structured: ["schema"] } },
      server: { detectServer: false },
    },
  });
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: structured.id });

  await expect(caller.buddy.draftHatchLock({ brief: "a green owl with a lantern" })).resolves.toStrictEqual(LOCK);
  // The cap and the stats read the ledger, so the metered draft's own money has to be there.
  expect((await caller.stats.overview())?.costUsd).toBe(usage.costUsd);
});

test("a rule watching asset.created fires on the hatch's own sheet write and reads back on the hatch trace", SLOW, async () => {
  using plan = finiteReplies<RowReply>("rows", []);
  const wire = hatchWire(plan);
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await switchOn(root);
  const { caller, principal } = await drawer(root);
  const { caller: other } = await drawer(root);
  // The hatcher's own rule, watching the one domain event a familiar's own action raises.
  const rule = await root.services.automation.createRule({
    principal,
    chatId: null,
    name: "Notes when a sheet lands",
    trigger: { bus: "domain", type: "asset.created" },
    timeZone: UTC_TIME_ZONE,
    actions: [{ type: "set_variable", scope: "global", key: "hatch_fired", op: "set", value: "yes" }],
  });
  await root.services.automation.setRuleEnabled({ principal, ruleId: rule.id, enabled: true });
  await caller.buddy.startHatch({ lock: LOCK, symmetric: true });
  const canonical = present((await caller.buddy.drawHatchCanonical()).canonical).assetId;
  await root.settleBackground();

  const fires = async (): Promise<readonly string[]> => (await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome);
  const fireOf = (assetId: BuddyHatchFireRecord["assetId"]): BuddyHatchFireRecord => ({
    kind: "hatch-fire",
    at: root.clock.now(),
    assetId,
    ownerUserId: principal.userId,
    ruleId: rule.id,
    ruleName: "Notes when a sheet lands",
    trigger: "asset.created",
    outcome: "fired",
  });
  // Positive control: the hatch's own write fired the rule, and the record names the asset it stored.
  expect(await fires()).toStrictEqual(["fired"]);
  await expect(caller.buddy.hatchTrace()).resolves.toStrictEqual({ records: [fireOf(canonical)] });

  // A second hatch write: the owner's records read newest first, the ring's own order.
  const redrawn = present((await caller.buddy.drawHatchCanonical()).canonical).assetId;
  await root.settleBackground();
  expect(redrawn).not.toBe(canonical);
  expect(await fires()).toStrictEqual(["fired", "fired"]);
  await expect(caller.buddy.hatchTrace()).resolves.toStrictEqual({ records: [fireOf(redrawn), fireOf(canonical)] });
  // The read is capped by its limit: the newest fire only.
  await expect(caller.buddy.hatchTrace({ limit: 1 })).resolves.toStrictEqual({ records: [fireOf(redrawn)] });

  // A plain upload by the same user fires the same rule and writes no hatch record: the join is the HATCH's. The miss
  // is not silent: the writer retries once on the next turn, then refuses the join by asset and rule in the log.
  using warn = vi.spyOn(root.logger, "warn");
  const uploaded = await root.services.assets.store({
    automationDepth: 0,
    principal,
    kind: "card",
    mime: "image/png",
    bytes: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)),
  });
  await root.settleBackground();
  expect(await fires()).toStrictEqual(["fired", "fired", "fired"]);
  await expect(caller.buddy.hatchTrace()).resolves.toStrictEqual({ records: [fireOf(redrawn), fireOf(canonical)] });
  expect(warn).toHaveBeenCalledWith(
    { assetId: uploaded.assetId, ruleId: rule.id },
    "buddy: a hatch fire names no hatch owner after a second lookup; the trace row is refused",
  );
  // The read is the hatch owner's: another user's hatches raise nothing here.
  await expect(other.buddy.hatchTrace()).resolves.toStrictEqual({ records: [] });
});

test("a rule on asset.created records the hatch fire for a packed sheet, whose drawing row is written just after its store", SLOW, async () => {
  using plan = finiteReplies<RowReply>(
    "rows",
    DRAWN_ROWS.map((row): RowReply => ({ row })),
  );
  const wire = hatchWire(plan);
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: wire.execute, startJobs: false });
  await switchOn(root);
  const { caller, principal } = await drawer(root);
  await caller.buddy.startHatch({ lock: LOCK, symmetric: true });
  await drawWholeRun(caller);
  // The rule is created after every drawing, so the pack's own sheet store is the only fact it can see. Nothing sits
  // between that store and the drawing row it is joined through.
  const rule = await root.services.automation.createRule({
    principal,
    chatId: null,
    name: "Notes when a sheet lands",
    trigger: { bus: "domain", type: "asset.created" },
    timeZone: UTC_TIME_ZONE,
    actions: [{ type: "set_variable", scope: "global", key: "hatch_fired", op: "set", value: "yes" }],
  });
  await root.services.automation.setRuleEnabled({ principal, ruleId: rule.id, enabled: true });

  const packed = await caller.buddy.packHatch();
  if (!packed.packed) {
    throw new Error(`the run did not pack: ${JSON.stringify(packed.problems)}`);
  }
  await root.settleBackground();
  const fires = await root.services.automation.listFires({ principal, ruleId: rule.id });
  expect(fires.map((fire) => fire.outcome)).toStrictEqual(["fired"]);
  const fired: BuddyHatchFireRecord = {
    kind: "hatch-fire",
    at: root.clock.now(),
    assetId: packed.pet.sheetAssetId,
    ownerUserId: principal.userId,
    ruleId: rule.id,
    ruleName: rule.name,
    trigger: "asset.created",
    outcome: "fired",
  };
  await expect(caller.buddy.hatchTrace()).resolves.toStrictEqual({ records: [fired] });
});
