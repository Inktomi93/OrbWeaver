// The stylelint patch: `selector-no-unmatchable` admits `:only-child` on the image pair's two view-transition
// pseudo-elements, which css-view-transitions-1 places in a pseudo-element tree, and still refuses it on a childless
// pseudo-element.
// Red: on the unpatched rule the view-transition cases are reported.
// @subject patches/stylelint@18.2.0.patch
import { expect, test } from "@orb/testkit/tooling";
import stylelint from "stylelint";
import { assertStylelintEngineSucceeded } from "./stylelint-result.ts";

const RULE = "selector-no-unmatchable";

async function unmatchable(selector: string): Promise<readonly string[]> {
  const { results } = await stylelint.lint({ code: `${selector} { opacity: 1; }`, config: { rules: { [RULE]: true } } });
  assertStylelintEngineSucceeded(results);
  return results.flatMap((result) => result.warnings.map((warning) => warning.rule));
}

test("an old or new view-transition image with no partner matches :only-child", async () => {
  expect(await unmatchable("::view-transition-old(orb-sheet):only-child")).toEqual([]);
  expect(await unmatchable("::view-transition-new(*):only-child")).toEqual([]);
});

test("a childless pseudo-element under a tree-structural pseudo-class is still unmatchable", async () => {
  expect(await unmatchable("::before:only-child")).toEqual([RULE]);
  expect(await unmatchable("::placeholder:only-child")).toEqual([RULE]);
  expect(await unmatchable("::view-transition-old(orb-sheet):first-child:empty")).toEqual([RULE]);
});
