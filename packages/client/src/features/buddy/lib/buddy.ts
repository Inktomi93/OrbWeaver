import { z } from "zod";

/** What `link_setting` answers: the address the card opens and the name it shows. The call's result is this as JSON.
 *  The Den reads it back from the stored transcript, so an unknown key is dropped, never a reason to lose the card. */
export const buddyLinkedSettingSchema = z
  .object({
    link: z.object({ group: z.string(), sub: z.string(), setting: z.string().optional() }).strip(),
    label: z.string(),
  })
  .strip();

/** The words a lock field should not lean on: personality, which a model draws as a literal face. A warning the
 *  lock step shows, never a refusal. */
const BUDDY_HATCH_PERSONALITY_WORDS = [
  "aloof",
  "cheerful",
  "cheery",
  "competent",
  "cynical",
  "dry",
  "friendly",
  "grumpy",
  "manic",
  "moody",
  "playful",
  "sarcastic",
  "sassy",
  "serious",
  "skeptical",
  "sceptical",
  "smug",
  "stoic",
  "witty",
  "wry",
] as const;

/** The personality words a lock field uses, in the order of the list. */
export function hatchPersonalityWords(text: string): readonly string[] {
  const words = new Set(text.toLowerCase().match(/[a-z]+/gu) ?? []);
  return BUDDY_HATCH_PERSONALITY_WORDS.filter((word) => words.has(word));
}
