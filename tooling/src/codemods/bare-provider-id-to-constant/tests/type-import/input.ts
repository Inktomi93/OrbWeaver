import type { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { z } from "zod";

type Spec = { readonly providerId: "vllm" | typeof OPENROUTER_PROVIDER_ID };
const metered = { providerId: "openrouter" };
export const parsed = z.object({});
