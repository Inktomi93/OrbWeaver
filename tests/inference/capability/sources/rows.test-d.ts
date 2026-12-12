// @subject packages/inference/src/capability/sources/rows.ts
// A shipped row's `match.ids` takes only ids a model table minted, so every other way a row file could spell an id list is
// a type error: written as text, held in a const, imported, built with `split`, handed through a helper's parameter,
// spread from another match, or chosen by a conditional. A table read and a per-key read pass.
import { expectTypeOf, test } from "vitest";
import { OPENAI_SPELLING, openAiIds, openAiIdsOf } from "#inference/capability/sources/models/openai.ts";
import type { ShippedRowInput } from "#inference/capability/sources/rows.ts";

type Match = NonNullable<ShippedRowInput["match"]>;

declare const imported: readonly string[];
declare const flag: boolean;
const held = { ids: ["gpt-5.5"] };
const byParameter = (id: string): { readonly ids: readonly string[] } => ({ ids: [id] });

test("an id list a row file spells itself is not a shipped match", () => {
  expectTypeOf({ ids: ["gpt-5.5", "gpt-5.4"] }).not.toExtend<Match>();
  expectTypeOf(held).not.toExtend<Match>();
  expectTypeOf({ ...held }).not.toExtend<Match>();
  expectTypeOf({ ids: imported }).not.toExtend<Match>();
  expectTypeOf({ ids: "gpt-5.5 gpt-5.4".split(" ") }).not.toExtend<Match>();
  expectTypeOf({ ids: [..."gpt-5.5 gpt-5.4".split(" ")] }).not.toExtend<Match>();
  expectTypeOf(byParameter("gpt-5.5")).not.toExtend<Match>();
  expectTypeOf(flag ? { ids: ["gpt-5.5"] } : { ids: openAiIdsOf(["gpt-5.4"]) }).not.toExtend<Match>();
});

test("ids a model table minted are a shipped match", () => {
  expectTypeOf({ ids: openAiIds(({ gpt4Chat }) => gpt4Chat, OPENAI_SPELLING.either) }).toExtend<Match>();
  expectTypeOf({ ids: openAiIdsOf(["gpt-5.5"]) }).toExtend<Match>();
  expectTypeOf({ ids: [...openAiIdsOf(["gpt-5.5"]), ...openAiIdsOf(["gpt-5.4"])] }).toExtend<Match>();
  // The control for the conditional: both branches from a table pass.
  expectTypeOf(flag ? { ids: openAiIdsOf(["gpt-5.5"]) } : { ids: openAiIdsOf(["gpt-5.4"]) }).toExtend<Match>();
});
