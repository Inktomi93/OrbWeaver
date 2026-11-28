// An activation names what the guest runs and what it was granted, never the limits it runs under: a resident always
// runs under the host's resident limits, so no caller can hand a plugin a wider CPU, heap or settlement wall.
// @subject packages/contracts/src/plugin/runtime-input.ts
import type { PluginInstanceCreateData } from "@orb/contracts/plugin";
import { expectTypeOf } from "vitest";

expectTypeOf<keyof PluginInstanceCreateData>().toEqualTypeOf<"mainJs" | "grants" | "chat" | "netHosts" | "label">();
