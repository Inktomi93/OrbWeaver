import type { MessageWindowCursor } from "@orb/contracts/search";
import { expectTypeOf } from "vitest";
import type { z } from "zod";
import type { listMessagesInputSchema } from "#contracts/chat/inputs.ts";

type Input = z.input<typeof listMessagesInputSchema>;
expectTypeOf<Input["cursor"]>().toEqualTypeOf<MessageWindowCursor | null | undefined>();
expectTypeOf<Extract<keyof Input, "beforeSeq">>().toEqualTypeOf<never>();
