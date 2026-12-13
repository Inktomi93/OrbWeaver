import { OPENROUTER_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { z } from "zod";

type Spec = { readonly providerId: typeof VLLM_PROVIDER_ID | typeof OPENROUTER_PROVIDER_ID };
const metered = { providerId: OPENROUTER_PROVIDER_ID };
export const parsed = z.object({});
