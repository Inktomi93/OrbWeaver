import { providerIdSchema } from "./other";
import { CUSTOM_OPENAI_PROVIDER_ID, LITEROUTER_PROVIDER_ID, NANOGPT_PROVIDER_ID, OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";

const PROVIDER = OPENAI_PROVIDER_ID;
const MODEL = "openai";
const row = { providerId: CUSTOM_OPENAI_PROVIDER_ID, provider: OPENROUTER_PROVIDER_ID, model: "openai", owned_by: "openai", tokenizeApi: "openai" };
const parsed = providerIdSchema.parse(VLLM_PROVIDER_ID);
const url = new URL("https://api.openai.com/v1");
const CUSTOM = CUSTOM_OPENAI_PROVIDER_ID;
const hit = rows.filter((row) => row.providerId === NANOGPT_PROVIDER_ID);
const made = await created(root, LITEROUTER_PROVIDER_ID, "some-model");
const cast = castId<ProviderId>(OPENAI_PROVIDER_ID);
const other = castId<ModelId>("openai");
tabA.pushRecentModel(OPENAI_PROVIDER_ID, "gpt-a");
function counter(root: Root, providerId: typeof VLLM_PROVIDER_ID | "llama-cpp"): void {}
function mode(kind: "vllm" | "ollama"): void {}
