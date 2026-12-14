// A sky the story states with a temperature and a visibility runs the whole scene-field path: the model's
// `update_scene` write lands in the stored weather, the next request's reminder and its `{{rpgSceneState}}` line carry
// both readings, and a later weather write that omits them replaces them with their empty values instead of leaving
// the old sky's readings behind. Production entry: `chat.send` on the composed root, whose folded turn stages the
// model's `update_scene` call through `applyUpdateScene`; read back through `rpg.getTrackerView` and the
// model-bound request bytes. Layer: server integration, because the subject is the write, the stored plane and what
// the model is handed. Red: an applier that leaves the readings out of the weather patch.
// @subject packages/server/src/domain/rpg/tools/apply.ts

import { DEFAULT_PROMPT_CONFIG, promptSectionIdSchema } from "@orb/contracts/preset";
import { rpgWeatherTemperatureText } from "@orb/contracts/rpg";
import { makePromptConfig } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import type { CoreWireReply } from "../../chat/engine/core-physical.ts";
import { coreFrame, coreSse } from "../../chat/engine/core-physical.ts";
import { TURN_SCENE_TOOL, turnRpgRoom } from "../../chat/verbs/turn-rpg-physical.ts";
import { requestText } from "../substrate/inherited-label-room.ts";

const SKY = { type: "snow", label: "driving sleet", temperatureC: -3.5, visibility: "a few paces" } as const;
const MACRO_MARK = "[sky-macro]";

/** A model reply that writes `weather` through the scene tool, recording the request it answers. */
function weatherBeat(weather: Readonly<Record<string, unknown>>, wires: string[]): CoreWireReply {
  return async (request): Promise<Response> => {
    wires.push(await requestText(request));
    return coreSse([
      coreFrame({
        choices: [
          {
            delta: {
              content: "The weather turns.",
              ["tool_calls"]: [
                {
                  index: 0,
                  id: `weather-beat-${String(wires.length)}`,
                  type: "function",
                  function: { name: TURN_SCENE_TOOL, arguments: JSON.stringify({ weather }) },
                },
              ],
            },
          },
        ],
      }),
      terminalSseLine({ finishReason: "tool_calls", usage: { promptTokens: 12, completionTokens: 8 } }),
    ]);
  };
}

test("a stated temperature and visibility are stored, shown to the model, and replaced by a later weather write that omits them", async () => {
  const wires: string[] = [];
  await using h = await turnRpgRoom([weatherBeat(SKY, wires), weatherBeat({ type: "clear", wind: "a hard gale" }, wires)], {
    promptConfig: makePromptConfig({
      sections: [
        {
          type: "literal",
          id: promptSectionIdSchema.parse("sky-macro"),
          name: "Sky",
          role: "system",
          content: `${MACRO_MARK}{{rpgSceneState}}${MACRO_MARK}`,
          enabled: true,
        },
        ...DEFAULT_PROMPT_CONFIG.sections,
      ],
    }),
  });
  const params = { principal: h.owner, chatId: h.chatId };

  await h.root.services.chat.send({ ...params, content: "The storm closes in." });
  await h.root.settleBackground();
  expect((await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient?.weather).toEqual(SKY);

  await h.root.services.chat.send({ ...params, content: "Describe the sky." });
  await h.root.settleBackground();
  const [beforeSky, afterSky] = wires;
  expect(beforeSky).not.toContain(SKY.visibility);
  const macro = afterSky?.split(MACRO_MARK)[1] ?? "";
  const reminder = (afterSky ?? "").replace(`${MACRO_MARK}${macro}${MACRO_MARK}`, "");
  for (const surface of [macro, reminder]) {
    expect(surface).toContain(SKY.label);
    expect(surface).toContain(rpgWeatherTemperatureText(SKY.temperatureC));
    expect(surface).toContain(SKY.visibility);
  }

  const replaced = (await h.root.services.rpg.getTrackerView({ ...params, signal: new AbortController().signal })).ambient?.weather;
  expect(replaced).toEqual({ type: "clear", label: "", temperatureC: null, visibility: "" });
  expect(replaced).not.toHaveProperty("wind");
});
