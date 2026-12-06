// @subject packages/server/src/domain/chat/engine/pipeline.ts
// A chat turn carries the preset's values that any offered route's model takes, so the selector can send it to the route
// that carries them: on DeepSeek's `auto` row the reasoning seed rides a continue to the `/beta` route, the one route
// that stamps it, and a closed turn no route can seed stays on the first route and tells the room the seed was dropped.
// The shipped DeepSeek row and its curated facts decide; only the provider's HTTP replies are scripted.
import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import { builtinProvider, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { makePromptConfig, nonEmpty, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { coreHttpRoom, coreProse } from "./core-physical.ts";

const SEED = "AUTHORED-SEED-TEXT";
const DEEPSEEK = "deepseek";
const DEEPSEEK_HOST = new URL(builtinProvider(DEEPSEEK)?.baseUrl ?? "").hostname;

async function bindDeepSeek(h: ChatRoot): Promise<void> {
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: DEEPSEEK, key: "synthetic-deepseek-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: DEEPSEEK,
    credentialId: credential.id,
    baseUrl: null,
    model: "deepseek-flash",
    declared: { kind: "generation", features: { detectServer: false } },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
}

async function adoptPreset(h: ChatRoot, params: UserIntent): Promise<void> {
  const preset = await h.caller.preset.create({
    name: "Seeded",
    kind: "custom",
    config: makePromptConfig({ params: { ...DEFAULT_PROMPT_CONFIG.params, ...params } }),
  });
  await h.caller.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
}

/** Each chat request the turn sent: the path it reached and its body as text. */
async function sent(h: ChatRoot): Promise<readonly { readonly path: string; readonly body: string }[]> {
  const requests = h.requests.filter((request) => request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions"));
  return await Promise.all(requests.map(async (request) => ({ path: new URL(request.url).pathname, body: await request.clone().text() })));
}

async function seedDrops(h: ChatRoot): Promise<number> {
  const events = await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId });
  return events.filter(
    ({ event }) => event.type === "warning" && event.code === SETTINGS_ADJUSTED_CODE && event.adjustment === WARNING_CODE.prefillReasoningDropped,
  ).length;
}

test("DeepSeek auto: a closed turn drops the seed aloud on the first route, and its continue carries the seed to /beta", async () => {
  await using h = await coreHttpRoom([(): Response => coreProse("The answer is"), (): Response => coreProse(" forty-two.")], {
    server: {
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: {
        resolver: (host): Promise<readonly string[]> =>
          host === DEEPSEEK_HOST ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted provider address: ${host}`)),
      },
    },
  });
  await bindDeepSeek(h);
  await adoptPreset(h, { reasoningSeed: SEED });

  const first = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
  const reply = first.messages.find((message) => message.role === "assistant");
  if (reply === undefined) {
    throw new Error("the first turn wrote no reply");
  }
  // No route stamps a seed on a turn with no continue row, so the first route carries it and the room hears the drop.
  const [closed] = nonEmpty(await sent(h));
  expect(closed.path.startsWith("/beta/")).toBe(false);
  expect(closed.body).not.toContain(SEED);
  expect(await seedDrops(h)).toBe(1);

  expect((await h.root.services.chat.continueTurn({ principal: h.owner, chatId: h.chatId, messageId: reply.id })).aborted).toBe(false);
  const continued = present((await sent(h))[1]);
  expect(continued.path.startsWith("/beta/")).toBe(true);
  expect(continued.body).toContain(SEED);
  expect(await seedDrops(h)).toBe(1);
});
