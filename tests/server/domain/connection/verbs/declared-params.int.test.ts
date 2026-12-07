// A connection's declared server parameters name a request field the app does not model: a body key that is a spelling of a
// knob the preset already draws is refused at create, update and the draft check with a pointer to that knob, under any
// casing and any `-` or `_`; a field the wire owns is refused, and so is a second parameter under one name.
// @subject packages/server/src/domain/connection/substrate/declared-params.ts

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { DeclaredCapability, DeclaredParam } from "@orb/contracts/inference";
import { CONNECTION_OP_CODES, DEFAULT_SAMPLER_KEYS } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

const LOCAL_BASE = "http://127.0.0.1:9999/v1";
const refusal = { code: CONNECTION_OP_CODES.declaredParamRefused };
const slider = (key: string): DeclaredParam => ({ type: "slider", key, label: key, min: 0, max: 1, default: 0.5 });
const declaring = (...params: readonly DeclaredParam[]): DeclaredCapability => ({ kind: "generation", server: { detectServer: false }, params: [...params] });

test("a body key that spells a modelled knob is refused with a pointer to it, whatever its case and separators", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: "custom-openai", credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;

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
  // A server's own spelling of a knob is that knob too: KoboldCpp's `rep_pen` is the repetition penalty.
  await expect(root.services.connection.create({ ...fields, declared: declaring(slider("rep_pen")) })).rejects.toMatchObject({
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
  const fields = { principal, providerId: "custom-openai", credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;
  await expect(root.services.connection.create({ ...fields, declared: declaring(slider("stream")) })).rejects.toMatchObject(refusal);
  await expect(root.services.connection.create({ ...fields, declared: declaring(slider("tail_free"), slider("Tail-Free")) })).rejects.toMatchObject(refusal);
});
