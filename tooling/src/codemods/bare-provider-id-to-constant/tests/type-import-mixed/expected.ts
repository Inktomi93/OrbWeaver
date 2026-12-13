import type { BuiltinProvider } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";

type Spec = { readonly providerId: typeof OPENROUTER_PROVIDER_ID; readonly kind: BuiltinProvider };
const metered = { providerId: OPENROUTER_PROVIDER_ID };
