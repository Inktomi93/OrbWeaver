// @subject packages/inference/src/plan/compose.ts
// The cross-route live suite's cases, offline: each model on each replayed route, every turn the live suite runs,
// through the same production funnel, with the vendor scripted to answer one short text reply. What the vendor accepts
// is `cross-route.int.test.ts`'s to judge; this replay holds what the route sends to the stated values in
// `cross-route.fixtures.ts`, so a planner change that moves a route's body turns red here with no key and no spend.
// `unreplayedReason` says which routes are not replayed, and why.
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { makeChatId } from "@orb/testkit/node/helpers";
import { afterAll, beforeAll, describe } from "vitest";
import { RUNTIME_KEY } from "../roles/runtime.fixtures.ts";
import type { LiveModel } from "./cross-route.fixtures.ts";
import {
  caseName,
  casesOf,
  connectionOn,
  driveCase,
  expectedView,
  factSkip,
  judgedView,
  LIVE_MODELS,
  replayRoot,
  sentFacts,
  unreplayedReason,
} from "./cross-route.fixtures.ts";

const ROOT_TIMEOUT_MS = 60_000;

function modelReplay(title: string, model: LiveModel): void {
  describe(title, () => {
    const lifetime = new AsyncDisposableStack();
    let root: ServerTestHarness | undefined;
    const rootOf = (): ServerTestHarness => {
      if (root === undefined) {
        throw new Error("the model's root was not built");
      }
      return root;
    };

    beforeAll(async () => {
      root = lifetime.use(await replayRoot());
    }, ROOT_TIMEOUT_MS);

    afterAll(async () => {
      await lifetime.disposeAsync();
    }, ROOT_TIMEOUT_MS);

    describe.concurrent("routes", () => {
      for (const entry of casesOf(model)) {
        const { route, turn } = entry;
        const skip = entry.skip ?? unreplayedReason(route);
        const note = skip === undefined ? "" : ` [skipped: ${skip}]`;
        test(`${caseName(model, route, turn)}${note}`, { skip: skip !== undefined }, async ({ skip: skipCase, expect: caseExpect }) => {
          // The scripted vendor reads no key, so the replay stores the synthetic one.
          const connection = await connectionOn(rootOf(), route, RUNTIME_KEY);
          const factReason = factSkip(turn, connection);
          if (factReason !== undefined) {
            skipCase(factReason);
          }
          const outcome = await driveCase(rootOf(), connection, turn, { chatId: makeChatId(), caseExpect });
          const expected = sentFacts(expectedView(route, turn, connection));
          expect(judgedView(route, turn, outcome, expected)).toEqual(expected);
        });
      }
    });
  });
}

for (const model of LIVE_MODELS) {
  modelReplay(model.name, model);
}
