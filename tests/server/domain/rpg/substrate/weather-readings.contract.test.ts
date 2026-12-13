// @subject packages/contracts/src/rpg/ambient.ts
// Production entries: `rpgWeatherSchema` (the stored row), `buildToolRoundWireTools` (the model-facing
// `update_scene` write surface) and `composePlaneTeaching` (the structured arm's steer). Layer: contract, because the
// subject is what the schema accepts, stores and shows a model. Each case is red against the schema that still carries
// `wind` and `description` and leaves the temperature and visibility out of the write field and the steer.
import { rpgGameConfigSchema, rpgWeatherSchema } from "@orb/contracts/rpg";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { buildToolRoundWireTools, composePlaneTeaching } from "#server/domain/rpg/substrate/extraction-prompt.ts";

const REFS = {
  actorRefs: ["Mira"],
  trackerWriteGroups: [],
  gameTrackerKeys: { deltaKeys: [], setKeys: [] },
  conditionNames: [],
  establishScene: { location: false, timeOfDay: false, presentCast: false },
};
const CONFIG = rpgGameConfigSchema.parse({});
const sceneParametersSchema = z.object({ properties: z.object({ weather: z.object({ properties: z.record(z.string(), z.unknown()) }) }) });

function weatherWriteKeys(): string[] {
  const scene = buildToolRoundWireTools(REFS, CONFIG, {}).find((tool) => tool.name === "update_scene");
  return Object.keys(sceneParametersSchema.parse(scene?.inputSchema).properties.weather.properties);
}

test("a stored sky keeps its label, temperature and visibility, drops the keys no step writes, and fills what a bare row leaves out", () => {
  expect(rpgWeatherSchema.parse({ type: "rain", label: "Steady rain", temperatureC: 4, visibility: "mist", wind: "gale", description: "grey" })).toEqual({
    type: "rain",
    label: "Steady rain",
    temperatureC: 4,
    visibility: "mist",
  });
  expect(rpgWeatherSchema.parse({ type: "clear" })).toEqual({ type: "clear", label: "", temperatureC: null, visibility: "" });
});

test("the update_scene weather write offers the temperature and visibility beside type and label, and nothing a step never writes", () => {
  expect(weatherWriteKeys()).toEqual(["type", "label", "temperatureC", "visibility"]);
});

test("every weather field the write offers is steered, on the tool description and on the structured arm's scene teaching", () => {
  const tool = buildToolRoundWireTools(REFS, CONFIG, {}).find((candidate) => candidate.name === "update_scene");
  const teaching = composePlaneTeaching({ config: CONFIG });
  for (const key of weatherWriteKeys()) {
    expect(tool?.description, `the update_scene description names weather.${key}`).toContain(key);
    expect(teaching, `the scene teaching names weather.${key}`).toContain(key);
  }
});
