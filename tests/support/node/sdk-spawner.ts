// The one way to spawn the scripted agent-sdk child: the scenario rides as an argument the child reads first.
import type { SdkScriptSpawn } from "./contract/sdk-process.ts";
import { createSdkProcessSpawner } from "./sdk-process.ts";
import type { SdkScenario } from "./sdk-scenario.ts";
import { SDK_SCENARIO_ARG } from "./sdk-scenario.ts";

const SDK_CHILD = new URL("./sdk-scripted-child.ts", import.meta.url);

/** A spawn function for the scripted child. A function scenario is read at each spawn, from that spawn's own options. */
export function scriptedSdkSpawner(scenario: SdkScenario | ((input: Parameters<SdkScriptSpawn>[0]) => SdkScenario)): SdkScriptSpawn {
  const spawn = createSdkProcessSpawner(SDK_CHILD);
  return (input) => {
    const chosen = typeof scenario === "function" ? scenario(input) : scenario;
    return spawn({ ...input, args: [...input.args, `${SDK_SCENARIO_ARG}${JSON.stringify(chosen)}`] });
  };
}
