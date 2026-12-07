// @subject packages/inference/src/route/select.ts
// The same model on every route we offer for it, against the live services: one small turn per case, through the
// production funnel, holding the body each route sent to the facts the resolve folded for that route, and the vendor's
// acceptance of the turn. OpenRouter cases also record the body OpenRouter forwarded upstream, and each model's last
// case diffs it against the direct route's body for the same turn. Tagged `live`, so only `E2E_LIVE=1` runs it. A case
// skips naming the key it looked for when none is set, and skips as "key unusable" on a 401 or 403. The run's spend is
// the last case: it must stay under `SPEND_CEILING_USD` (cross-route.fixtures.ts). A known finding the request shows
// fails its case every run and registers as a known failure; one the vendor's reply decides passes as the finding when
// the turn fails with that finding's error.
import type { ChatApi } from "@orb/contracts/inference";
import type { ChatId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { makeChatId, ownedTempDir } from "@orb/testkit/node/helpers";
import { afterAll, beforeAll, describe } from "vitest";
import type { BodyDiff, CaseOutcome, CrossRouteCase, CrossRouteTurn, JudgedView, LiveModel, LiveRoute } from "./cross-route.fixtures.ts";
import {
  caseName,
  casesOf,
  connectionOn,
  crossRouteRoot,
  diffBodies,
  driveCase,
  errorText,
  expectedView,
  factSkip,
  judgedView,
  keyFor,
  LIVE_MODELS,
  LIVE_TIMEOUT_MS,
  SPEND_CEILING_USD,
  spendOf,
  vendorFindingHit,
} from "./cross-route.fixtures.ts";
import { keyUnusableReason } from "./live-key.fixtures.ts";

const ROOT_TIMEOUT_MS = 60_000;
const ERROR_NOTE_CHARS = 600;

const spend = { usd: 0, unpriced: 0, cases: 0 };

/** What each model's cases sent, by route label and turn, for the upstream diff. */
type SentBodies = Map<string, Map<CrossRouteTurn, CaseOutcome>>;

function remember(sent: SentBodies, label: string, turn: CrossRouteTurn, outcome: CaseOutcome): void {
  const byTurn = sent.get(label) ?? new Map<CrossRouteTurn, CaseOutcome>();
  byTurn.set(turn, outcome);
  sent.set(label, byTurn);
}

/** How a case registers: skipped with its reason, a known failure naming its finding, or a case. */
function register(entry: CrossRouteCase): { readonly skip: boolean; readonly fails: boolean; readonly note: string } {
  if (entry.skip !== undefined) {
    return { skip: true, fails: false, note: ` [skipped: ${entry.skip}]` };
  }
  return entry.finding === undefined ? { skip: false, fails: false, note: "" } : { skip: false, fails: true, note: ` [known finding: ${entry.finding}]` };
}

type Skip = (note?: string) => never;

/** One case's live turn, skipping with the reason when its key is missing or the vendor refuses it. */
async function liveOutcome(
  root: ServerTestHarness,
  route: LiveRoute,
  turn: CrossRouteTurn,
  { skip, caseExpect }: { readonly skip: Skip; readonly caseExpect: typeof expect },
): Promise<CaseOutcome> {
  const key = keyFor(route);
  if (key === null) {
    return skip(`no key: ${route.keyNames.join(" and ")} are set in neither the environment nor the main checkout's env file`);
  }
  const connection = await connectionOn(root, route, key);
  const factReason = factSkip(turn, connection);
  if (factReason !== undefined) {
    return skip(factReason);
  }
  const chatId: ChatId = makeChatId();
  const outcome = await driveCase(root, connection, turn, { chatId, caseExpect });
  const reason = keyUnusableReason(outcome.error);
  return reason === undefined ? outcome : skip(reason);
}

/** Adds the case to the run's spend and names its own. */
function tally(outcome: CaseOutcome): string {
  const usd = spendOf(outcome);
  spend.cases += 1;
  spend.usd += usd ?? 0;
  spend.unpriced += usd === null ? 1 : 0;
  return `spend ${usd === null ? "unpriced" : `$${usd.toFixed(6)}`}`;
}

/** Each OpenRouter case's forwarded body against the direct route's body for the same turn, and the settled cases that
 *  came back with no forwarded body, by api. */
function upstreamDiffs(
  routed: readonly LiveRoute[],
  sent: SentBodies,
): { readonly diffs: Record<string, readonly BodyDiff[]>; readonly missingEcho: Partial<Record<ChatApi, number>> } {
  const diffs: Record<string, readonly BodyDiff[]> = {};
  const missingEcho: Partial<Record<ChatApi, number>> = {};
  for (const route of routed) {
    for (const [turn, outcome] of sent.get(route.label) ?? []) {
      const direct = sent.get(route.direct ?? "")?.get(turn)?.bodies[0];
      const [upstream] = outcome.upstreamBodies;
      if (upstream === undefined && outcome.error === null) {
        missingEcho[route.api] = (missingEcho[route.api] ?? 0) + 1;
      }
      if (upstream !== undefined && direct !== undefined) {
        diffs[`${route.label}/${turn}`] = diffBodies(upstream, direct);
      }
    }
  }
  return { diffs, missingEcho };
}

// The title rides as a parameter: `vitest/valid-title` takes an argument, not a member read.
function modelSuite(title: string, model: LiveModel): void {
  describe(title, () => {
    const lifetime = new AsyncDisposableStack();
    const sent: SentBodies = new Map();
    let root: ServerTestHarness | undefined;
    const rootOf = (): ServerTestHarness => {
      if (root === undefined) {
        throw new Error("the model's root was not built");
      }
      return root;
    };

    beforeAll(async () => {
      const agentSdk = model.routes.some((route) => route.api === "agent-sdk");
      // The Agent SDK runtime needs a home; a fresh one keeps the operator's own Claude state out of the child.
      const home = agentSdk ? await ownedTempDir(lifetime, "orb-live-cross-route-home-") : undefined;
      root = lifetime.use(await crossRouteRoot(home === undefined ? {} : { sdkNative: {}, hostEnv: { ["HOME"]: home } }));
    }, ROOT_TIMEOUT_MS);

    afterAll(async () => {
      await lifetime.disposeAsync();
    }, ROOT_TIMEOUT_MS);

    describe.concurrent("routes", () => {
      for (const entry of casesOf(model)) {
        const { route, turn } = entry;
        const { skip: skipped, fails, note } = register(entry);
        test(`${caseName(model, route, turn)}${note}`, { tags: ["live"], timeout: LIVE_TIMEOUT_MS, skip: skipped, fails }, async ({
          skip,
          annotate,
          expect: caseExpect,
        }) => {
          const outcome = await liveOutcome(rootOf(), route, turn, { skip, caseExpect });
          remember(sent, route.label, turn, outcome);
          await annotate(tally(outcome), "spend");
          if (outcome.error !== null) {
            await annotate(errorText(outcome.error).slice(0, ERROR_NOTE_CHARS), "error");
          }
          const expected = expectedView(route, turn, outcome.connection);
          const vendorFinding = vendorFindingHit(model, route, outcome.error);
          if (vendorFinding !== undefined) {
            await annotate(vendorFinding, "known finding");
          }
          // A turn the vendor's reply sent into a known finding passes as that finding: the turn was refused, which its
          // matched error shows, so the one part it must read is that it was not accepted.
          const judged: JudgedView = vendorFinding === undefined ? expected : { accepted: false };
          expect(judgedView(route, turn, outcome, judged)).toEqual(judged);
        });
      }
    });

    const routed = model.routes.filter((route) => route.direct !== undefined);
    test.skipIf(routed.length === 0 || model.skip !== undefined)(
      `${model.name}: every settled OpenRouter chat case carries its forwarded body, and the diffs against the direct route's are annotated`,
      { tags: ["live"] },
      async ({ annotate }) => {
        const { diffs, missingEcho } = upstreamDiffs(routed, sent);
        await annotate(JSON.stringify({ missingEcho, diffs }), "upstream-diff");
        // A settled chat-completions case asked for the echo, and the capture reads its first frame.
        expect(missingEcho["chat-completions"] ?? 0).toBe(0);
      },
    );
  });
}

for (const model of LIVE_MODELS) {
  modelSuite(model.name, model);
}

test("one run's spend stays under the ceiling", { tags: ["live"] }, async ({ annotate }) => {
  await annotate(JSON.stringify(spend), "spend-total");
  expect(spend.usd).toBeLessThan(SPEND_CEILING_USD);
});
