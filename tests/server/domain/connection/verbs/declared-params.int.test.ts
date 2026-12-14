// A connection's declared server parameters name a request field the app does not model: a body key that is a spelling of a
// knob the preset already draws is refused at create, update and the draft check with a pointer to that knob, under any
// casing and any `-` or `_`; a field the wire owns is refused, and so is a second parameter under one name. A name every
// object already has is refused as a parameter, a knob's sent-as name or one of its extra spellings. Only a connection on
// the user's own server declares parameters: a hosted row refuses them at every door, and so does a move onto one, which
// also refuses the own routes and server type the moved row states.
// @subject packages/server/src/domain/connection/substrate/declared-params.ts

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { BeltOwnedBodyKey, DeclaredCapability, DeclaredParam, DeclaredRouteKey, ProviderDef } from "@orb/contracts/inference";
import {
  bodyKeyNameIssue,
  borrowedRoutes,
  builtinProvider,
  CONNECTION_OP_CODES,
  CUSTOM_OPENAI_PROVIDER_ID,
  DEFAULT_SAMPLER_KEYS,
  declaredRouteKeyOf,
  declaredTwiceText,
  forbiddenBodyKeyText,
  MAX_PARAM_KEY_LENGTH,
  MAX_PARAM_TEXT_LENGTH,
  OPENAI_PROVIDER_ID,
  OUTPUT_CAP_FIELDS,
  providerIdSchema,
  VLLM_PROVIDER_ID,
} from "@orb/contracts/inference";
import { FORBIDDEN_KEYS } from "@orb/kit/custom-parameters";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { leadingRouteKey } from "#contracts/inference/providers.ts";
import { hostedServerParamsText } from "#server/domain/connection/substrate/override.ts";

const LOCAL_BASE = "http://127.0.0.1:9999/v1";
const CUSTOM = CUSTOM_OPENAI_PROVIDER_ID;
const HOSTED = OPENAI_PROVIDER_ID;
const HOSTED_MODEL = "gpt-6-luna";
const refusal = { code: CONNECTION_OP_CODES.declaredParamRefused };
const OWN_TOP_K = "my_top_k";
const STREAM = "stream" satisfies BeltOwnedBodyKey;
const MODEL_FIELD = "model" satisfies BeltOwnedBodyKey;
const slider = (key: string): DeclaredParam => ({ type: "slider", key, label: key, min: 0, max: 1, default: 0.5 });
const declaring = (...params: readonly DeclaredParam[]): DeclaredCapability => ({ kind: "generation", server: { detectServer: false }, params: [...params] });

function rowOf(id: string): ProviderDef {
  const row = builtinProvider(id);
  if (row === undefined) {
    throw new Error(`${id} is a built-in row`);
  }
  return row;
}

/** The custom server's chat route, where a knob's sent-as name is declared. */
function chatRouteOf(row: ProviderDef): DeclaredRouteKey {
  const { wire, api, path } = leadingRouteKey(row);
  return declaredRouteKeyOf({ wire, ...(path === null ? {} : { path }) }, api);
}
const CHAT_ROUTE = chatRouteOf(rowOf(CUSTOM));

/** KoboldCpp's own spelling of the repetition penalty: one its row reads that is neither the shared key nor the knob's name. */
const KOBOLD_REP_PEN = rowOf("koboldcpp")
  .routes.flatMap((route) => route.features?.samplerAliases?.repetitionPenalty ?? [])
  .find((key) => key !== DEFAULT_SAMPLER_KEYS.repetitionPenalty);

/** A knob sent under `key`, and one of its extra spellings, on the custom server's chat route. */
const sentAs = (key: string): DeclaredCapability => ({
  kind: "generation",
  server: { detectServer: false },
  routes: [{ route: CHAT_ROUTE, features: { samplerKeys: { topK: key } } }],
});
const spelledAlso = (key: string): DeclaredCapability => ({
  kind: "generation",
  server: { detectServer: false },
  routes: [{ route: CHAT_ROUTE, features: { samplerAliases: { topK: [OWN_TOP_K, key] } } }],
});

test("a body key that spells a modelled knob is refused with a pointer to it, whatever its case and separators", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: CUSTOM, credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;

  // The control: a field no knob models is taken and reads back.
  const row = await root.services.connection.create({ ...fields, declared: declaring(slider("tail_free")) });
  expect(row.declared?.params).toEqual([slider("tail_free")]);

  // The wire spelling, its hyphenated and its camel forms are one name: Min-P.
  for (const key of [DEFAULT_SAMPLER_KEYS.minP, "min-p", "MinP", "MIN_P"]) {
    const attempt = root.services.connection.create({ ...fields, declared: declaring(slider(key)) });
    await expect(attempt).rejects.toMatchObject(refusal);
    await expect(attempt).rejects.toThrow(ADJUSTED_KNOB_NAMES.minP.label);
    await expect(attempt).rejects.toMatchObject({ detail: { key, knob: "minP" } });
    await expect(root.services.connection.update({ principal, connectionId: row.id, patch: { declared: declaring(slider(key)) } })).rejects.toMatchObject(
      refusal,
    );
  }
  // A server's own spelling of a knob is that knob too.
  expect(KOBOLD_REP_PEN).toBeDefined();
  await expect(root.services.connection.create({ ...fields, declared: declaring(slider(KOBOLD_REP_PEN ?? "")) })).rejects.toMatchObject({
    detail: { knob: "repetitionPenalty" },
  });

  const checked = await root.services.connection.checkDraft({
    principal,
    draft: { providerId: fields.providerId, baseUrl: LOCAL_BASE, model: fields.model, declared: declaring(slider("min-p")) },
  });
  expect(checked.admitted).toBe(false);
  // The refused writes left the stored parameter as it was.
  expect((await root.services.connection.get({ principal, connectionId: row.id })).declared?.params).toEqual([slider("tail_free")]);
});

test("a field the wire owns, and a second parameter under one name, are refused", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: CUSTOM, credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;
  await expect(root.services.connection.create({ ...fields, declared: declaring(slider(STREAM)) })).rejects.toMatchObject({
    ...refusal,
    detail: { key: STREAM, owner: "wire" },
  });
  const twice = root.services.connection.create({ ...fields, declared: declaring(slider("tail_free"), slider("Tail-Free")) });
  await expect(twice).rejects.toMatchObject(refusal);
  await expect(twice).rejects.toThrow(declaredTwiceText("Tail-Free"));
  // A field the planner computes is not a parameter either: the output cap would override the reply length.
  await expect(root.services.connection.create({ ...fields, declared: declaring(slider(OUTPUT_CAP_FIELDS[0])) })).rejects.toMatchObject({
    ...refusal,
    detail: { key: OUTPUT_CAP_FIELDS[0], owner: "planner" },
  });
});

test.for(FORBIDDEN_KEYS)("%s is refused as a parameter, a sent-as name and an extra spelling, at every door, with the reason", async (key) => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: CUSTOM, credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;
  const reason = forbiddenBodyKeyText(key);

  // The control: the same shapes under a free name save.
  const row = await root.services.connection.create({ ...fields, declared: declaring(slider("tail_free")) });
  await expect(root.services.connection.create({ ...fields, declared: sentAs(OWN_TOP_K) })).resolves.toBeDefined();
  await expect(root.services.connection.create({ ...fields, declared: spelledAlso("top_k_also") })).resolves.toBeDefined();

  const asParam = root.services.connection.create({ ...fields, declared: declaring(slider(key)) });
  await expect(asParam).rejects.toMatchObject(refusal);
  await expect(asParam).rejects.toThrow(reason);
  const update = root.services.connection.update({ principal, connectionId: row.id, patch: { declared: declaring(slider(key)) } });
  await expect(update).rejects.toMatchObject(refusal);
  await expect(update).rejects.toThrow(reason);
  const draft = await root.services.connection.checkDraft({
    principal,
    draft: { providerId: CUSTOM, baseUrl: LOCAL_BASE, model: fields.model, declared: declaring(slider(key)) },
  });
  expect(draft).toMatchObject({ admitted: false, issues: [expect.stringContaining(reason)] });

  for (const declared of [sentAs(key), spelledAlso(key)]) {
    const attempt = root.services.connection.create({ ...fields, declared });
    await expect(attempt).rejects.toMatchObject({ code: CONNECTION_OP_CODES.samplerKeyRefused, detail: { knob: "topK", key } });
    await expect(attempt).rejects.toThrow(reason);
  }
  expect((await root.services.connection.get({ principal, connectionId: row.id })).declared?.params).toEqual([slider("tail_free")]);
});

// A sent-as name rides every turn as a body key and echoes into its refusal, so it meets a parameter key's rule.
const NOT_ONE_NAME = "options.top_k";
const PAST_THE_BOUND = "k".repeat(MAX_PARAM_KEY_LENGTH + 1);

test.for([NOT_ONE_NAME, PAST_THE_BOUND])("a sent-as name or an extra spelling %s is refused at create and update, with the reason", async (key) => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: CUSTOM, credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;
  const reason = present(bodyKeyNameIssue(key));
  // The control: a free name saves.
  const row = await root.services.connection.create({ ...fields, declared: sentAs(OWN_TOP_K) });
  for (const declared of [sentAs(key), spelledAlso(key)]) {
    const attempt = root.services.connection.create({ ...fields, declared });
    await expect(attempt).rejects.toMatchObject({ code: CONNECTION_OP_CODES.samplerKeyRefused, detail: { knob: "topK", key } });
    await expect(attempt).rejects.toThrow(reason);
    await expect(root.services.connection.update({ principal, connectionId: row.id, patch: { declared } })).rejects.toThrow(reason);
  }
});

// A name the refusal quotes that is not one name, exactly at the length bound, so only the dot refuses it.
const AT_THE_BOUND = `options.${"k".repeat(MAX_PARAM_KEY_LENGTH - "options.".length)}`;

test("a refused sent-as name is quoted whole at the bound, and cut to the bound past it", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: CUSTOM, credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;
  expect(AT_THE_BOUND).toHaveLength(MAX_PARAM_KEY_LENGTH);

  const atBound = root.services.connection.create({ ...fields, declared: sentAs(AT_THE_BOUND) });
  await expect(atBound).rejects.toMatchObject({ code: CONNECTION_OP_CODES.samplerKeyRefused, message: expect.stringContaining(`"${AT_THE_BOUND}"`) });

  const past = root.services.connection.create({ ...fields, declared: sentAs(PAST_THE_BOUND) });
  const shown = PAST_THE_BOUND.slice(0, MAX_PARAM_KEY_LENGTH);
  await expect(past).rejects.toMatchObject({ code: CONNECTION_OP_CODES.samplerKeyRefused, message: expect.stringContaining(`"${shown}`) });
  // The quote stops at the bound: neither the whole name nor the bound's prefix closed as if it were the name.
  await expect(past).rejects.toMatchObject({ message: expect.not.stringContaining(PAST_THE_BOUND) });
  await expect(past).rejects.toMatchObject({ message: expect.not.stringContaining(`"${shown}"`) });
});

test("a declared text default past its bound is refused at create, update and the draft check, and one at the bound saves", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: CUSTOM, credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;
  const text = (value: string): DeclaredParam => ({ type: "text", key: "grammar", label: "Grammar", default: value });
  const atBound = text("x".repeat(MAX_PARAM_TEXT_LENGTH));
  const past = declaring(text("x".repeat(MAX_PARAM_TEXT_LENGTH + 1)));

  // The control: a value at the bound saves and reads back.
  const row = await root.services.connection.create({ ...fields, declared: declaring(atBound) });
  expect(row.declared?.params).toEqual([atBound]);

  const create = root.services.connection.create({ ...fields, declared: past });
  await expect(create).rejects.toMatchObject(refusal);
  await expect(create).rejects.toThrow(String(MAX_PARAM_TEXT_LENGTH));
  await expect(root.services.connection.update({ principal, connectionId: row.id, patch: { declared: past } })).rejects.toMatchObject(refusal);
  const draft = await root.services.connection.checkDraft({
    principal,
    draft: { providerId: CUSTOM, baseUrl: LOCAL_BASE, model: fields.model, declared: past },
  });
  expect(draft.admitted).toBe(false);
  expect((await root.services.connection.get({ principal, connectionId: row.id })).declared?.params).toEqual([atBound]);
});

test("an extra spelling another owner holds is refused like a sent-as name", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: CUSTOM, credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;
  await expect(root.services.connection.create({ ...fields, declared: spelledAlso("top_k_also") })).resolves.toBeDefined();
  await expect(root.services.connection.create({ ...fields, declared: spelledAlso(MODEL_FIELD) })).rejects.toMatchObject({
    code: CONNECTION_OP_CODES.samplerKeyRefused,
    detail: { knob: "topK", key: MODEL_FIELD, owner: "wire" },
  });
  await expect(root.services.connection.create({ ...fields, declared: spelledAlso(DEFAULT_SAMPLER_KEYS.temperature) })).rejects.toMatchObject({
    code: CONNECTION_OP_CODES.samplerKeyRefused,
    detail: { knob: "topK", key: DEFAULT_SAMPLER_KEYS.temperature, owner: "knob", ownerKnob: "temperature" },
  });
});

test("a knob's name on this connection is that knob's: a parameter under it is refused, and its old name stays the knob's", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: CUSTOM, credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;
  const renamed = (...params: readonly DeclaredParam[]): DeclaredCapability => ({ ...sentAs(OWN_TOP_K), params: [...params] });
  // The control: the rename alone saves, beside a parameter no knob holds.
  await expect(root.services.connection.create({ ...fields, declared: renamed(slider("tail_free")) })).resolves.toBeDefined();
  await expect(root.services.connection.create({ ...fields, declared: renamed(slider(OWN_TOP_K)) })).rejects.toMatchObject({
    ...refusal,
    detail: { key: OWN_TOP_K, owner: "knob", knob: "topK" },
  });
});

test("a knob's sent-as name another owner holds is refused at the write, and its own or a free name saves", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: CUSTOM, credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;
  const row = await root.services.connection.create({ ...fields, declared: sentAs(OWN_TOP_K) });
  const owners = [
    { key: MODEL_FIELD, owned: { owner: "wire" } },
    { key: DEFAULT_SAMPLER_KEYS.temperature, owned: { owner: "knob", ownerKnob: "temperature" } },
  ] as const;
  for (const { key, owned } of owners) {
    const refused = { code: CONNECTION_OP_CODES.samplerKeyRefused, detail: { knob: "topK", key, ...owned } };
    await expect(root.services.connection.create({ ...fields, declared: sentAs(key) })).rejects.toMatchObject(refused);
    await expect(root.services.connection.update({ principal, connectionId: row.id, patch: { declared: sentAs(key) } })).rejects.toMatchObject(refused);
  }
  // A knob sent under a declared parameter's key collides with it; the parameter is the one refused, naming the knob.
  await expect(root.services.connection.create({ ...fields, declared: { ...sentAs("tail_free"), params: [slider("tail_free")] } })).rejects.toMatchObject({
    code: CONNECTION_OP_CODES.declaredParamRefused,
    detail: { key: "tail_free", owner: "knob", knob: "topK" },
  });
  await expect(root.services.connection.create({ ...fields, declared: sentAs(DEFAULT_SAMPLER_KEYS.topK) })).resolves.toBeDefined();
});

test("a hosted connection declares no server parameters, at create, update and the draft check", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const hosted = { principal, providerId: HOSTED, credentialId: null, baseUrl: null, model: HOSTED_MODEL } as const;
  const reason = hostedServerParamsText(rowOf(HOSTED).label);

  // The control: a hosted row saves a declaration without parameters, and the own server saves the parameter.
  const row = await root.services.connection.create({ ...hosted, declared: { kind: "generation" } });
  // An editor that removed its last parameter sends the empty list, which declares nothing, so a hosted row takes it.
  await expect(root.services.connection.create({ ...hosted, declared: { kind: "generation", params: [] } })).resolves.toBeDefined();
  await expect(
    root.services.connection.create({
      principal,
      providerId: CUSTOM,
      credentialId: null,
      baseUrl: LOCAL_BASE,
      model: "owned-model",
      declared: declaring(slider("tail_free")),
    }),
  ).resolves.toBeDefined();

  const create = root.services.connection.create({ ...hosted, declared: declaring(slider("tail_free")) });
  await expect(create).rejects.toMatchObject(refusal);
  await expect(create).rejects.toThrow(reason);
  const update = root.services.connection.update({ principal, connectionId: row.id, patch: { declared: declaring(slider("tail_free")) } });
  await expect(update).rejects.toMatchObject(refusal);
  await expect(update).rejects.toThrow(reason);
  const draft = await root.services.connection.checkDraft({
    principal,
    draft: { providerId: HOSTED, baseUrl: null, model: HOSTED_MODEL, declared: declaring(slider("tail_free")) },
  });
  expect(draft).toMatchObject({ admitted: false, issues: [reason] });
  expect((await root.services.connection.get({ principal, connectionId: row.id })).declared?.params).toBeUndefined();
});

// A row's own server URL survives a patch that sends none, and a hosted row takes no URL, so the base URL rule refuses every
// move off an own server onto a hosted row: the parameters, own routes and server type the row states never reach one.
test("a connection on its own server cannot move onto a hosted row, whatever it states", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const own = { principal, providerId: CUSTOM, credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;
  const statements: readonly DeclaredCapability[] = [
    declaring(slider("tail_free")),
    { kind: "generation", server: { detectServer: false }, ownRoutes: borrowedRoutes(rowOf(CUSTOM)) },
    { kind: "generation", server: { detectServer: false }, serverType: providerIdSchema.parse(VLLM_PROVIDER_ID) },
  ];

  // The control: a move to another own-server row lands and keeps what the row states.
  const between = await root.services.connection.create({ ...own, declared: declaring(slider("tail_free")) });
  await expect(root.services.connection.update({ principal, connectionId: between.id, patch: { providerId: VLLM_PROVIDER_ID } })).resolves.toMatchObject({
    providerId: VLLM_PROVIDER_ID,
    declared: { params: [slider("tail_free")] },
  });

  for (const declared of statements) {
    const row = await root.services.connection.create({ ...own, declared });
    await expect(root.services.connection.update({ principal, connectionId: row.id, patch: { providerId: HOSTED, baseUrl: null } })).rejects.toMatchObject({
      code: CONNECTION_OP_CODES.baseUrlShape,
    });
    expect(await root.services.connection.get({ principal, connectionId: row.id })).toMatchObject({ providerId: CUSTOM, declared });
  }
});
