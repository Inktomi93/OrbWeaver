// The structured carriers a route can be asked for, weakest to strongest. A leaf module because two neighbours need it
// and neither owns it: `tasks.ts` states what a task requires, `capability/generation.ts` states what a route accepts,
// and routing the type through either one makes the two import each other.

/** `schema` constrains the reply to a JSON schema natively; `json-object` only guarantees an object; `tool-forced`
 *  puts the schema in a forced tool's arguments; `prompted` asks in prose and parses. A route states the ones it
 *  ACCEPTS, so a route that takes `json_object` and refuses a schema says `["json-object"]` instead of reporting
 *  "none". */
export const STRUCTURED_SHAPES = ["prompted", "json-object", "tool-forced", "schema"] as const;
export type StructuredShape = (typeof STRUCTURED_SHAPES)[number];
