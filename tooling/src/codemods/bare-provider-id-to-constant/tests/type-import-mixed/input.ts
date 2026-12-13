import type { BuiltinProvider, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";

type Spec = { readonly providerId: typeof OPENROUTER_PROVIDER_ID; readonly kind: BuiltinProvider };
const metered = { providerId: "openrouter" };
