import { expect } from "vitest";
import { MS_PER_SECOND, MS_PER_MINUTE } from "@orb/kit/time";


expect(MS_PER_MINUTE + MS_PER_SECOND).toBe(61_000);
