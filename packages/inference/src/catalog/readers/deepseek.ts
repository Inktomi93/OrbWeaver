// DeepSeek's model list: the window and output cap the service runs, the input each model takes and its effort levels.

import { EFFORT_LEVELS } from "@orb/contracts/inference";
import { z } from "zod";
import { MODELS_PATH } from "#backends/http";
import { hostedInput, hostedRows, STATED_TEXT } from "#src/catalog/endpoint-hosted.ts";
import { STATED_NAMES, unknownInputWords, withStated } from "#src/catalog/endpoint-read.ts";
import { reportUnknownModalities, STATED_LIMIT, statedLimits } from "#src/catalog/rows.ts";
import type { EndpointFetchArgs, ModelInfoReader } from "#src/contract/catalog.ts";
import type { EndpointModel } from "#src/contract/runtime.ts";
import { listedIdSchema } from "#src/contract/runtime.ts";

/** The live list's fields this reader keeps (api-docs.deepseek.com Models list, live 2026-11-16): the window and
 *  output cap the service runs, what each model takes as input, and the effort levels its `reasoning_effort`
 *  accepts. `api_capabilities` describes the Anthropic route and stays a loose unknown. */
const deepseekRowSchema = z.looseObject({
  id: listedIdSchema,
  name: STATED_TEXT,
  context_window: STATED_LIMIT,
  max_output_tokens: STATED_LIMIT,
  input_modalities: STATED_NAMES,
  effort: z.looseObject({ supported_levels: STATED_NAMES, default_level: STATED_TEXT }).optional().catch(undefined),
});
type DeepSeekRow = z.infer<typeof deepseekRowSchema>;

/** The effort words the model states, and whether thinking is switchable: `reasoning_effort: "none"` is the off
 *  (Thinking Mode guide; measured 2026-11-16 — no `reasoning_content` came back), so `false` is always among the
 *  values and this reader never states a mandatory thinker. */
function deepseekThinking(row: DeepSeekRow): EndpointModel["thinking"] {
  const stated = row.effort?.supported_levels;
  if (stated === undefined) {
    return;
  }
  const levels = EFFORT_LEVELS.filter((level) => stated.includes(level));
  if (levels.length === 0) {
    return;
  }
  return { values: [...levels, false], default: row.effort?.default_level ?? true };
}

async function fetchDeepSeekModels(args: EndpointFetchArgs): Promise<EndpointModel[]> {
  const rows = await hostedRows(
    args,
    { path: MODELS_PATH, label: "DeepSeek models", limits: { window: ["context_window"], output: ["max_output_tokens"] } },
    deepseekRowSchema,
  );
  reportUnknownModalities(
    args.warn,
    "DeepSeek models",
    unknownInputWords(rows, (row) => row.input_modalities),
  );
  return rows.map((row) => {
    const limits = statedLimits(row.context_window, row.max_output_tokens);
    const thinks = row.effort !== undefined;
    return withStated(
      { id: row.id, contextLength: limits.window },
      {
        kind: "generation",
        name: row.name,
        // The hosted service runs every model at its stated window; there is nothing above it to clamp to.
        contextTrained: limits.window ?? undefined,
        maxCompletionTokens: limits.output,
        input: hostedInput(row.input_modalities, {}),
        thinks: thinks ? true : undefined,
        thinking: thinks ? deepseekThinking(row) : undefined,
        probed: true,
      },
    );
  });
}

export const deepSeekReader: ModelInfoReader = { list: fetchDeepSeekModels };
