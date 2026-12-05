// llama.cpp's `GET /props`: the one reader detection and the endpoint list share. A single-model server describes its
// loaded model; a router (`role: "router"`) describes no model, only itself.

import { z } from "zod";

/** The role a multi-model router states, whose bare `/props` describes no model. */
export const LLAMA_CPP_ROUTER_ROLE = "router";

export const llamaCppPropsSchema = z.looseObject({
  role: z.string().optional(),
  // `audio` is not declared: the server may report it, but no request path sends audio, so it never reaches a row.
  modalities: z.looseObject({ vision: z.boolean().optional(), video: z.boolean().optional() }).optional(),
  /** Per-template booleans (`supports_tools`, `supports_system_role`, …), kept whole. */
  ["chat_template_caps"]: z.record(z.string(), z.boolean()).optional(),
  ["default_generation_settings"]: z
    .looseObject({ ["n_ctx"]: z.number().int().optional(), params: z.record(z.string(), z.unknown()).nullable().optional() })
    .optional(),
  ["build_info"]: z.string().optional(),
});

/** Whether a `/props` answer is llama.cpp's own. KoboldCpp serves `/props` too, with neither field. */
export function namesLlamaCpp(props: z.infer<typeof llamaCppPropsSchema>): boolean {
  return props.build_info !== undefined || props.chat_template_caps !== undefined;
}
