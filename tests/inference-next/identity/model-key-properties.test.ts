// @subject packages/inference-next/src/identity/model-key.ts
// The model key's three properties over generated ids. They sit in their own file so a mutation run can drive them
// alone (`pnpm test:mutation <file> --tests <this file>`): each property must kill a planted break by itself, not
// borrow a kill from the named cases in `model-key.test.ts`.
import { expect, test } from "@orb/testkit/node";
import type { ModelSpellingForm } from "@orb/testkit/node/arbitraries";
import { DISTINCT_SUFFIXES, distinctModels, modelIdTexts, modelSpellings } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";
import { modelKeyOf } from "#inference-next/identity/model-key.ts";

test("folding a key again changes nothing", () => {
  fc.assert(
    fc.property(modelIdTexts, (id) => {
      const key = modelKeyOf(id);
      expect(modelKeyOf(key)).toBe(key);
    }),
  );
});

test("every dotted, dashed, dated and tagged spelling of one model lands on one key", () => {
  const reached = new Set<string>();
  const formName = (form: ModelSpellingForm): string => `${form.version}/${form.date}/${String(form.latest)}`;
  fc.assert(
    fc.property(modelSpellings, (model) => {
      for (const spelling of model.spellings) {
        reached.add(formName(spelling.form));
        expect(modelKeyOf(spelling.id), spelling.id).toBe(model.key);
      }
    }),
  );
  // The sample crossed every boundary the fold reads: both version forms, every date form, tagged and untagged.
  expect(reached.size).toBe(2 * 4 * 2);
});

test("a free serving or a preview never shares a key with its model, under any spelling of either", () => {
  const reached = new Set<string>();
  fc.assert(
    fc.property(distinctModels, ({ model, other, suffix }) => {
      reached.add(suffix);
      for (const spelling of model.spellings) {
        for (const otherSpelling of other.spellings) {
          expect(modelKeyOf(spelling.id), `${spelling.id} beside ${otherSpelling.id}`).not.toBe(modelKeyOf(otherSpelling.id));
        }
      }
    }),
  );
  expect(reached).toEqual(new Set(DISTINCT_SUFFIXES));
});
