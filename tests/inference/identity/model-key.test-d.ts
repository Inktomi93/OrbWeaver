// @subject packages/inference/src/identity/model-key.ts
// A key is branded or structured and never a string (the model-facts plan's typing rule). The model key returns the
// `ModelId` brand, so a bare string cannot stand in for a folded key; the route key is a record of typed members, so a
// joined string is not one, and a scope read before a route is chosen cannot carry a member it does not know. The
// fold's distinct pairs are runtime values: their refusals live in `model-key.test.ts`, which a type cannot evaluate.
// Model ids: gpt-4o is the dated-snapshot spelling the key type folds.
import type { ProviderId, RouteKey } from "@orb/contracts/inference";
import { WIRE } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { expectTypeOf, test } from "vitest";
import type { RouteScope } from "#inference/contract/identity.ts";
import { findModel, modelKeyOf } from "#inference/identity/model-key.ts";

declare const provider: ProviderId;

test("the model key is the ModelId brand, never a bare string", () => {
  expectTypeOf(modelKeyOf("gpt-4o-2024-08-06")).toEqualTypeOf<ModelId>();
  expectTypeOf<string>().not.toExtend<ReturnType<typeof modelKeyOf>>();
  // @ts-expect-error a hand-spelled string is not a folded key
  const handSpelled: ReturnType<typeof modelKeyOf> = "gpt-4o";
  expectTypeOf(handSpelled).toEqualTypeOf<ModelId>();
});

test("a listed row comes back as its own row type", () => {
  const rows = [{ id: "gpt-4o", contextLength: 128_000 }] as const;
  expectTypeOf(findModel(rows, "gpt-4o")).toEqualTypeOf<(typeof rows)[number] | undefined>();
});

test("the route key is a record of its members, never a joined string", () => {
  expectTypeOf<keyof RouteKey>().toEqualTypeOf<"provider" | "wire" | "api" | "path" | "nativeChat" | "samplerEnvelope">();
  expectTypeOf<string>().not.toExtend<RouteKey>();
  // @ts-expect-error a concatenated route string is not a route key
  const joined: RouteKey = "openai|openai-compat|responses";
  // @ts-expect-error every member is stated, `null` where the route states none
  const partial: RouteKey = { provider, wire: WIRE.openaiCompat, api: "responses" };
  const full: RouteKey = { provider, wire: WIRE.openaiCompat, api: "responses", path: null, nativeChat: null, samplerEnvelope: null };
  expectTypeOf([joined, partial, full]).toBeArray();
});

test("a route scope names only its provider and wire", () => {
  const scope: RouteScope = { provider, wire: WIRE.googleGenerativeAi };
  // @ts-expect-error a scope is read before a route is chosen, so it cannot claim an api
  const claimsApi: RouteScope = { provider, wire: WIRE.openaiCompat, api: "responses" };
  expectTypeOf([scope, claimsApi]).toBeArray();
});
