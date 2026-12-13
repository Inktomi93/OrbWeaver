// @subject tooling/src/snap/ops/stage-connection.ts
// `--stage-connection` against the composed product over real loopback HTTP: a named key becomes the owner's chat
// connection while its value stays out of every surface snap writes, and the local engine is admitted on a stage
// whose allowlist refuses it.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import { BUDDY_TASK, CONNECTION_OP_CODES, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { appendedBy, nonEmpty, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { createServerHarness, SECRET_BOX_TEST_KEY, servePhysicalPeer } from "@orb/testkit/node/composed";
import { expect, test } from "@orb/testkit/tooling";
import { EXIT } from "../../../../tooling/src/floor/cli/exit-contract.ts";
import { installOutputSink } from "../../../../tooling/src/floor/cli/log.ts";
import { stageBandPorts } from "../../../../tooling/src/floor/host/ports.ts";
import { TOOLS_DECLARED_CAPABILITY } from "../../../../tooling/src/floor/http/local-engine.ts";
import { connectOrb, stageRefusalReason } from "../../../../tooling/src/floor/http/stage-trpc.ts";
import { withProcessEnv } from "../../../../tooling/src/floor/process/process-env.ts";
import { PRIVATE_MASK } from "../../../../tooling/src/snap/contract/disk-safe-argv.ts";
import type { EnsureStageOps, StageRow } from "../../../../tooling/src/snap/contract/stage.ts";
import type { StageConnectionSeed } from "../../../../tooling/src/snap/contract/stage-connection.ts";
import { STAGE_CONNECTION_LABEL_PREFIX, STAGE_HOSTED_CONNECTIONS, STAGE_LOCAL_ENGINE } from "../../../../tooling/src/snap/contract/stage-connection.ts";
import { diskSafeArgv } from "../../../../tooling/src/snap/lib/disk-safe-argv.ts";
import { forgetPrivateValues, privateText, scrubPrivateText } from "../../../../tooling/src/snap/lib/private-values.ts";
import { currentSnapStageProvenance } from "../../../../tooling/src/snap/lib/run-provenance.ts";
import { STAGE_ROOT_REL } from "../../../../tooling/src/snap/lib/stage-plan.ts";
import { configureStage } from "../../../../tooling/src/snap/ops/guards.ts";
import { parseSnapArgs } from "../../../../tooling/src/snap/ops/parse.ts";
import { LOCAL_ENGINE_URL_ENV, resolveStageConnectionSeed, seedStageConnection } from "../../../../tooling/src/snap/ops/stage-connection.ts";
import { writeRow } from "../../../../tooling/src/snap/ops/stage-marker.ts";

const KEY_NAME = "OPENROUTER_PROBE_KEY";
/** Planted keys: any surface that holds either string leaked it. The earlier one is what a previous run seeded. */
const SENTINEL = "stgkey-planted-sentinel-6d1f0b9e4a27c3";
const EARLIER = "stgkey-planted-earlier-91c4e07b2d55af";
const ENGINE_MODEL = "stgkey-engine-model";
const GEMINI_KEY_NAME = "GEMINI_PROBE_KEY";
/** The header Google's native API reads a key from. */
const GOOGLE_KEY_HEADER = "x-goog-api-key";
const CHAT_TASK = "chat";
const IMAGE_TASK = "generateImage";
const LOOPBACK = "127.0.0.1";
/** The window a vLLM engine stamps on the model card it serves from `GET /v1/models`. */
const ENGINE_WINDOW = 32_768;

/** The model list a real vLLM answers with: the card fields `detectServer` identifies it by, and the window it runs the
 *  model at. A seed reads both — the model id it binds and the window it declares on the row. */
function vllmListing(): Response {
  return Response.json({
    object: "list",
    data: [
      {
        id: ENGINE_MODEL,
        object: "model",
        created: 0,
        ["owned_by"]: "vllm",
        root: `/models/${ENGINE_MODEL}`,
        parent: null,
        ["max_model_len"]: ENGINE_WINDOW,
        permission: [],
      },
    ],
  });
}

function chatConnectionId(
  bindings: readonly { readonly task: string; readonly binding: { readonly connectionId: UserConnectionId | null } | null }[],
): UserConnectionId | null {
  return bindings.find((row) => row.task === CHAT_TASK)?.binding?.connectionId ?? null;
}

/** The message a synchronous refusal throws, so a test can assert on what a surface printed. */
function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("the call was expected to refuse");
}

test("a named key becomes the owner's chat connection, and its value reaches only the provider", async () => {
  forgetPrivateValues();
  using _forget = { [Symbol.dispose]: forgetPrivateValues };
  const authorizations: string[] = [];
  await using root = await createServerHarness({
    env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
    physicalPeer: () => LOOPBACK,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    // The provider's host resolves to a public peer, so the dial reaches the scripted edge below.
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    providerFetch: (input, init) => {
      authorizations.push(new Request(input, init).headers.get("authorization") ?? "");
      return Promise.resolve(Response.json({ data: { label: "stgkey", usage: 0, limit: null } }));
    },
  });
  const api = connectOrb(`http://${LOOPBACK}:${String((await root.listen()).port)}`);
  const seed: StageConnectionSeed = { kind: "key", name: KEY_NAME, key: privateText(SENTINEL) };

  const earlier = await seedStageConnection(api, { kind: "key", name: KEY_NAME, key: privateText(EARLIER) });
  const seeded = await seedStageConnection(api, seed);

  const connections = await api.connection.list.query();
  const boundConnectionId = chatConnectionId(await api.connection.listBindings.query());
  const chat = connections.find((connection) => connection.id === boundConnectionId);
  const canned = STAGE_HOSTED_CONNECTIONS[KEY_NAME];
  const expected = { label: `${STAGE_CONNECTION_LABEL_PREFIX} ${KEY_NAME}`, providerId: canned.providerId, model: canned.model, tasks: [canned.task] };
  expect([earlier, seeded]).toEqual([expected, expected]);
  expect(chat).toMatchObject({ label: expected.label, providerId: expected.providerId, model: expected.model });
  expect(seeded.tasks).toEqual([CHAT_TASK]);
  expect(connections.filter((connection) => connection.label === seeded.label)).toHaveLength(1);
  const credentials = await api.credentials.list.query();
  expect(credentials.filter((credential) => credential.label === seeded.label)).toHaveLength(1);
  if (chat === undefined) {
    throw new Error("the seed bound no chat connection");
  }
  // The positive control: the bound connection dials its provider with the newest planted key, not the earlier one.
  const probed = await appendedBy(authorizations, () => api.connection.probe.mutate({ connectionId: chat.id }));
  expect(probed.entries.map((value) => [value.includes(SENTINEL), value.includes(EARLIER)])).toEqual(probed.entries.map(() => [true, false]));

  // Everything snap prints, writes or reads back from the stage.
  const surfaces = [
    JSON.stringify({ earlier, seeded, seed, connections, credentials }),
    root.observability.logLines().join("\n"),
    root.observability
      .traces(100)
      .map((trace) => JSON.stringify(trace))
      .join("\n"),
  ];
  for (const planted of [SENTINEL, EARLIER]) {
    expect(nonEmpty(surfaces).filter((surface) => surface.includes(planted))).toEqual([]);
  }
  // Page text the stage echoes is scrubbed, because sending the key noted it.
  expect(scrubPrivateText(`echo ${SENTINEL} echo`)).toBe(`echo ${PRIVATE_MASK} echo`);
});

test("a Gemini key binds the owner's image role, leaves chat alone, and its value reaches only the provider", async () => {
  forgetPrivateValues();
  using _forget = { [Symbol.dispose]: forgetPrivateValues };
  const keys: string[] = [];
  await using root = await createServerHarness({
    env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
    physicalPeer: () => LOOPBACK,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    providerFetch: (input, init) => {
      keys.push(new Request(input, init).headers.get(GOOGLE_KEY_HEADER) ?? "");
      return Promise.resolve(Response.json({ models: [] }));
    },
  });
  const api = connectOrb(`http://${LOOPBACK}:${String((await root.listen()).port)}`);

  const seeded = await seedStageConnection(api, { kind: "key", name: GEMINI_KEY_NAME, key: privateText(SENTINEL) });

  const canned = STAGE_HOSTED_CONNECTIONS[GEMINI_KEY_NAME];
  const expected = { label: `${STAGE_CONNECTION_LABEL_PREFIX} ${GEMINI_KEY_NAME}`, providerId: canned.providerId, model: canned.model, tasks: [canned.task] };
  expect(seeded).toEqual(expected);
  expect(seeded.tasks).toEqual([IMAGE_TASK]);
  const bindings = await api.connection.listBindings.query();
  const imageConnectionId = bindings.find((row) => row.task === IMAGE_TASK)?.binding?.connectionId ?? null;
  const image = (await api.connection.list.query()).find((connection) => connection.id === imageConnectionId);
  expect(image).toMatchObject({ label: expected.label, providerId: "google", model: expected.model });
  // The image model cannot hold the chat role, so the seed must not have bound it there.
  expect(chatConnectionId(bindings)).toBeNull();
  if (image === undefined) {
    throw new Error("the seed bound no image connection");
  }
  // The positive control: the bound connection dials its provider with the planted key.
  const probed = await appendedBy(keys, () => api.connection.probe.mutate({ connectionId: image.id }));
  expect(probed.entries).not.toHaveLength(0);
  expect(nonEmpty(probed.entries).filter((value) => value !== SENTINEL)).toEqual([]);
  const credentials = await api.credentials.list.query();
  const surfaces = [
    JSON.stringify({ seeded, bindings, credentials }),
    root.observability.logLines().join("\n"),
    root.observability
      .traces(100)
      .map((trace) => JSON.stringify(trace))
      .join("\n"),
  ];
  expect(nonEmpty(surfaces).filter((surface) => surface.includes(SENTINEL))).toEqual([]);
});

test("a key typed where its name belongs never reaches run.json or a refusal line", async () => {
  const named = parseSnapArgs(["/", "--stage-connection", KEY_NAME]);
  expect([named.errors, named.stageConnection, named.isolated]).toEqual([[], KEY_NAME, true]);
  expect(diskSafeArgv(["/", "--stage-connection", KEY_NAME])).toEqual(["/", "--stage-connection", KEY_NAME]);

  const pasted = parseSnapArgs(["/", "--stage-connection", SENTINEL]);
  expect(pasted.errors).toHaveLength(1);
  expect(pasted.stageConnection).toBeNull();
  expect(JSON.stringify(pasted)).not.toContain(SENTINEL);
  expect(diskSafeArgv(["/", "--stage-connection", SENTINEL])).toEqual(["/", "--stage-connection", PRIVATE_MASK]);

  // A pasted value can itself hold a colon; the refusal names the grammar, never the half that may be a key.
  const colonKey = parseSnapArgs(["/", "--stage-connection", `${SENTINEL}:tail`]);
  expect(colonKey.stageConnection).toBeNull();
  expect(colonKey.errors).toEqual([expect.stringContaining("not a builtin provider")]);
  expect(colonKey.errors.join("\n")).not.toContain(SENTINEL);
  expect(diskSafeArgv(["/", "--stage-connection", `${SENTINEL}:tail`])).toEqual(["/", "--stage-connection", PRIVATE_MASK]);

  // A provider:model pair keeps its provider as provenance, never its model: a key pasted where the model belongs
  // has no whitespace either, so the model half cannot be told from one and is masked.
  const pair = parseSnapArgs(["/", "--stage-connection", "openai:gpt-5.2"]);
  expect([pair.errors, pair.stageConnection]).toEqual([[], "openai:gpt-5.2"]);
  expect(diskSafeArgv(["/", "--stage-connection", "openai:gpt-5.2"])).toEqual(["/", "--stage-connection", `openai:${PRIVATE_MASK}`]);
  expect(diskSafeArgv(["/", "--stage-connection", `openai:${SENTINEL}`])).toEqual(["/", "--stage-connection", `openai:${PRIVATE_MASK}`]);
  // The missing-key refusal names the provider and the env names, never the model half that may be a key.
  const refusal = await withProcessEnv("OPENAI_API_KEY", "", () =>
    withProcessEnv("OPENAI_PROBE_KEY", "", async () => messageOf(() => resolveStageConnectionSeed(`openai:${SENTINEL}`))),
  );
  expect(refusal).toContain("openai:<model>");
  expect(refusal).not.toContain(SENTINEL);
  const oauth = parseSnapArgs(["/", "--stage-connection", "claude-sub:claude-sonnet-5"]);
  expect(oauth.errors).toEqual([expect.stringContaining("sign-in")]);
  expect(oauth.stageConnection).toBeNull();
  expect(diskSafeArgv(["/", "--stage-connection", "claude-sub:claude-sonnet-5"])).toEqual(["/", "--stage-connection", PRIVATE_MASK]);
  // A key name the fixed choices do not cover is told to name its model, never echoed as a failure.
  const keyOnly = parseSnapArgs(["/", "--stage-connection", "OPENAI_PROBE_KEY"]);
  expect(keyOnly.errors).toEqual([expect.stringContaining("name its model as openai:<model>")]);
  expect(diskSafeArgv(["/", "--stage-connection", "OPENAI_PROBE_KEY"])).toEqual(["/", "--stage-connection", "OPENAI_PROBE_KEY"]);

  // A seed lands in the stage this run boots, so pointing the run at an existing stack refuses.
  expect(parseSnapArgs(["/", "--base", `http://${LOOPBACK}:1`, "--stage-connection", KEY_NAME]).errors).toEqual([
    expect.stringContaining("--stage-connection"),
  ]);
});

test("--stage-connection local names the engine's address, and refuses a run that names none", async () => {
  // The choice carries no port of its own: the run's LOCAL_ENGINE_URL is the one input, so a stage can never be
  // seeded against a port this repository assumed.
  const address = `http://${LOOPBACK}:41001/v1`;
  const named = await withProcessEnv(LOCAL_ENGINE_URL_ENV, address, async () => resolveStageConnectionSeed(STAGE_LOCAL_ENGINE));
  expect(named).toEqual({ kind: "local", baseUrl: address });

  const refusal = await withProcessEnv(LOCAL_ENGINE_URL_ENV, "", async () => messageOf(() => resolveStageConnectionSeed(STAGE_LOCAL_ENGINE)));
  expect(refusal).toContain("--stage-connection local");
  expect(refusal).toContain(LOCAL_ENGINE_URL_ENV);
});

/** A serving stage row on the harness's port; the planted census hands it back, so nothing boots. */
function servingRow(serverPort: number): StageRow {
  return {
    band: 0,
    sha: "0".repeat(40),
    dir: "/stgkey/.cache/snap-stage/000000000000",
    serverPort,
    vitePort: stageBandPorts(0).vite,
    checkout: "/stgkey",
    ownerPid: null,
    startedAt: new Date(0).toISOString(),
    lastUsedAt: new Date(0).toISOString(),
    sessions: [],
    dbProvenance: null,
    rsyncs: 0,
    holders: [],
  };
}

test("a seeding run's printed lines and stage provenance hold no key, when it binds and when it refuses", async () => {
  forgetPrivateValues();
  using _forget = { [Symbol.dispose]: forgetPrivateValues };
  const home = mkdtempSync(join(tmpdir(), "stgkey-guards-"));
  using _scratch = { [Symbol.dispose]: (): void => rmSync(home, { recursive: true, force: true }) };
  mkdirSync(join(home, STAGE_ROOT_REL), { recursive: true });
  const lines: string[] = [];
  using _sink = { [Symbol.dispose]: installOutputSink({ line: (line) => lines.push(line), warn: (line) => lines.push(line) }) };
  const exits: (number | null)[] = [];
  const failures: (string | null)[] = [];
  // With storage on the seed binds; with it off the stage refuses the key, which is printed as the run's stage error.
  for (const secretBox of [{ secretBoxKey: SECRET_BOX_TEST_KEY }, {}]) {
    await using root = await createServerHarness({
      env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
      physicalPeer: () => LOOPBACK,
      ...secretBox,
    });
    const serving = servingRow((await root.listen()).port);
    writeRow(home, serving);
    const ops: EnsureStageOps = {
      repoRoot: (): string => serving.checkout,
      resolveRef: (): string => serving.sha,
      markerRoot: (): string => home,
      // The one arm that hands back a serving row without probing it; which arm the allocator picks is not this case's subject.
      acquireStageBand: () => ({ allocation: { kind: "shared-reuse", band: serving.band, row: serving }, views: [] }),
      armStageKeeper: (_home, armed) => armed,
    };
    exits.push(await withProcessEnv(KEY_NAME, SENTINEL, () => configureStage(parseSnapArgs(["/", "--stage-connection", KEY_NAME]), ops)));
    failures.push(currentSnapStageProvenance()?.failure ?? null);
  }

  expect(exits).toEqual([null, EXIT.toolError]);
  // The positive controls: the bind names its connection, and the refusal reaches both the printed line and run.json.
  expect(lines.filter((line) => line.includes(`"${STAGE_CONNECTION_LABEL_PREFIX} ${KEY_NAME}"`))).toHaveLength(1);
  const refusal = present(failures[1]);
  expect(lines.filter((line) => line.includes(refusal))).toHaveLength(1);
  expect(nonEmpty([...lines, ...failures]).filter((surface) => surface?.includes(SENTINEL))).toEqual([]);
});

test("the local engine is admitted at its own host and port on a stage whose allowlist refuses it", async () => {
  await using engine = await servePhysicalPeer((request) =>
    Promise.resolve(new URL(request.url).pathname.endsWith("/models") ? vllmListing() : new Response(null, { status: 404 })),
  );
  // A multi-user deployment's allowlist floor is empty, so a loopback engine is refused until the owner admits it.
  await using root = await createServerHarness({
    env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" },
    physicalPeer: () => LOOPBACK,
    providerFetch: fetch,
  });
  const api = connectOrb(`http://${LOOPBACK}:${String((await root.listen()).port)}`);
  const baseUrl = `${engine.origin}/v1`;
  const before = (await api.settings.getAppSettingsWithOverrides.query()).resolved.privateEndpointAllowlist;
  const refusal = await api.connection.draftCatalogModels.mutate({ providerId: VLLM_PROVIDER_ID, baseUrl }).then(
    () => null,
    (error: unknown) => stageRefusalReason(error),
  );
  expect(refusal).toBe(CONNECTION_OP_CODES.baseUrlRefused);

  const seeded = await seedStageConnection(api, { kind: "local", baseUrl });

  const after = (await api.settings.getAppSettingsWithOverrides.query()).resolved.privateEndpointAllowlist;
  expect(after).toEqual([...before, new URL(engine.origin).host]);
  const boundConnectionId = chatConnectionId(await api.connection.listBindings.query());
  const chat = (await api.connection.list.query()).find((connection) => connection.id === boundConnectionId);
  expect(chat).toMatchObject({ label: seeded.label, providerId: VLLM_PROVIDER_ID, baseUrl, model: ENGINE_MODEL });
});

test("the local engine seeds a row that declares tools and can hatch the familiar", async () => {
  await using engine = await servePhysicalPeer((request) =>
    Promise.resolve(new URL(request.url).pathname.endsWith("/models") ? vllmListing() : new Response(null, { status: 404 })),
  );
  await using root = await createServerHarness({
    env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
    physicalPeer: () => LOOPBACK,
    providerFetch: fetch,
  });
  const api = connectOrb(`http://${LOOPBACK}:${String((await root.listen()).port)}`);
  const seed: StageConnectionSeed = { kind: "local", baseUrl: `${engine.origin}/v1` };

  const seeded = await seedStageConnection(api, seed);
  const connection = (await api.connection.list.query()).find((row) => row.label === seeded.label);
  if (connection === undefined) {
    throw new Error("the seed bound no connection");
  }
  expect(connection).toMatchObject({ declared: TOOLS_DECLARED_CAPABILITY, allowBackground: true });
  // The row states the window the engine's own list answered with, so the hatch judges a size instead of a guess.
  expect(connection.declared?.generation?.context?.window).toBe(ENGINE_WINDOW);
  expect(seeded.tasks).toEqual([CHAT_TASK]);
  // The hatch judges the same row: it declares tool calls and funds background work, so it is pickable.
  expect(await api.buddy.hatchModels.query()).toContain(connection.id);
  await api.buddy.hatch.mutate({ grants: [], connectionId: connection.id });
  expect((await api.buddy.status.query()).hatched).toBe(true);

  // A later seed finds the hatch's buddy role and re-points it at the row, so the familiar runs on this model.
  const rebound = await seedStageConnection(api, seed);
  expect(rebound.tasks).toEqual([CHAT_TASK, BUDDY_TASK]);
  const buddy = (await api.connection.listBindings.query()).find((row) => row.task === BUDDY_TASK)?.binding?.connectionId ?? null;
  expect(buddy).toBe(connection.id);
});

test("a local engine whose list states no window seeds a row the hatch still refuses as guessed", async () => {
  await using engine = await servePhysicalPeer((request) =>
    Promise.resolve(
      new URL(request.url).pathname.endsWith("/models")
        ? Response.json({ object: "list", data: [{ id: ENGINE_MODEL, object: "model" }] })
        : new Response(null, { status: 404 }),
    ),
  );
  await using root = await createServerHarness({
    env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
    physicalPeer: () => LOOPBACK,
    providerFetch: fetch,
  });
  const api = connectOrb(`http://${LOOPBACK}:${String((await root.listen()).port)}`);

  const seeded = await seedStageConnection(api, { kind: "local", baseUrl: `${engine.origin}/v1` });
  const connection = (await api.connection.list.query()).find((row) => row.label === seeded.label);
  if (connection === undefined) {
    throw new Error("the seed bound no connection");
  }
  // The seed stated only what the engine answered: an engine that states no window leaves the row on the guess.
  expect(connection.declared?.generation?.context).toBeUndefined();
  // The positive control: the row is servable and offered, so the hatch reaches its window judge rather than a miss.
  expect(await api.buddy.hatchModels.query()).toContain(connection.id);
  const refusal = await api.buddy.hatch.mutate({ grants: [], connectionId: connection.id }).then(
    () => null,
    (error: unknown) => stageRefusalReason(error),
  );
  expect(refusal).toBe(CONNECTION_OP_CODES.windowGuessed);
  expect((await api.buddy.status.query()).hatched).toBe(false);
});

test("a cloud key seeds a row that declares tools and can hatch the familiar", async () => {
  await using root = await createServerHarness({
    env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
    physicalPeer: () => LOOPBACK,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    providerFetch: () => Promise.resolve(Response.json({ data: { label: "stgkey", usage: 0, limit: null } })),
  });
  const api = connectOrb(`http://${LOOPBACK}:${String((await root.listen()).port)}`);

  const seeded = await seedStageConnection(api, { kind: "key", name: KEY_NAME, key: privateText(SENTINEL) });
  const connection = (await api.connection.list.query()).find((row) => row.label === seeded.label);
  if (connection === undefined) {
    throw new Error("the seed bound no connection");
  }
  expect(connection).toMatchObject({ declared: TOOLS_DECLARED_CAPABILITY, allowBackground: true });
  expect(seeded.tasks).toEqual([CHAT_TASK]);
  expect(await api.buddy.hatchModels.query()).toContain(connection.id);
  await api.buddy.hatch.mutate({ grants: [], connectionId: connection.id });
  const buddy = (await api.connection.listBindings.query()).find((row) => row.task === BUDDY_TASK)?.binding?.connectionId ?? null;
  expect(buddy).toBe(connection.id);
});

test("a provider:model choice reads its provider's env key and seeds that model", async () => {
  await using root = await createServerHarness({
    env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
    physicalPeer: () => LOOPBACK,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    providerFetch: () => Promise.resolve(Response.json({ object: "list", data: [] })),
  });
  const api = connectOrb(`http://${LOOPBACK}:${String((await root.listen()).port)}`);

  // google has ONE operator key name, so this reads the same name in any environment.
  const seed = await withProcessEnv("GEMINI_PROBE_KEY", SENTINEL, async () => resolveStageConnectionSeed("google:gemini-3-pro"));
  if (seed.kind !== "provider-model") {
    throw new Error(`expected a provider:model seed, got ${seed.kind}`);
  }
  expect([seed.providerId, seed.model, seed.keyName, seed.key.reveal()]).toEqual(["google", "gemini-3-pro", "GEMINI_PROBE_KEY", SENTINEL]);

  const seeded = await seedStageConnection(api, seed);
  expect(seeded).toEqual({ label: `${STAGE_CONNECTION_LABEL_PREFIX} google:gemini-3-pro`, providerId: "google", model: "gemini-3-pro", tasks: [CHAT_TASK] });
  const bindings = await api.connection.listBindings.query();
  const connection = (await api.connection.list.query()).find((row) => row.id === chatConnectionId(bindings));
  expect(connection).toMatchObject({
    label: seeded.label,
    providerId: "google",
    model: "gemini-3-pro",
    declared: TOOLS_DECLARED_CAPABILITY,
    allowBackground: true,
  });
});
