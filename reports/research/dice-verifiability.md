# Dice verifiability in a shared room

Item 3215. Lane `cb-witness`, 2026-12-13. Investigation only.

## The short answer

Our player roll is a fair server roll, but nothing ties the message to it. The verb rolls, returns a string, and
forgets it. The client pastes the string into an editable draft. Any `[dice: … → N]` text, whether typed by a
member or written by the model, renders as a dice chip and sets the "player rolled" flag.

This allows three cheats, in order of how much they matter:

1. **Roll-shopping**: roll, dislike it, clear the draft, roll again. This needs no typing at all.
2. **Typing a stamp by hand.**
3. **The model writing a stamp in its reply.**

**Recommendation:** roll at send time on the server, Marinara's pattern. Store the result on the message in a
server-written field. Render a chip only from that field, and render a typed stamp as plain text.

## Ours

### The player roll

- **Verb.** `rollDice` (`packages/server/src/domain/rpg/verbs/roll-dice.ts:58-70`) checks the caller is a room
  member (line 60) and parses the notation within bounds (lines 24-33). It rolls with the injected server
  CSPRNG (`ctx.randomInt`, line 65) and returns `{ rolls, stamp }`, where
  `stamp = "[dice: <label><notation> → <total>]"` (line 67).
- **Nothing is stored.** The header says so: "Zero durable state" (lines 1-4), and "a client-supplied seed is
  NEVER honored".
- **Client.**
  - `rollIntoDraft` (`packages/client/src/features/rpg/components/rpg-dice-composer-items.tsx:25-31`) calls the
    verb.
  - `insertStamp` (lines 19-22) appends the stamp text to the composer draft, which the member can then edit,
    delete, or replace with another roll before sending.
- **Parse.** The stamp is recognised from text alone by `DICE_ONLY_RE` (`packages/kit/src/content/index.ts:951`)
  and turned into a `dice` content span by `scanDiceStamps` (lines 1064-1083). Nothing checks the span against a
  roll.
- **What the GM is told.** `playerRolledDice` (`packages/server/src/domain/rpg/chat-ops/gather.ts:66-76`) sets the
  turn's "player rolled" note whenever the user text tokenizes to a `dice` span. Its own comment: "A stamp is
  authored text, not proof of a server roll; the flag only says one is there."
- **Display.** A reply paragraph holding a dice span is split out so its chip renders
  (`packages/client/src/features/chat/lib/reply-parts.ts:131`). That applies to a model's reply as much as a
  user's.

### The model roll

- **Tool.** `roll_dice` (`packages/server/src/domain/rpg/tools/index.ts:219-236`) rolls with `ctx.randomInt` and
  returns `{ notation, total, faces, reason }` as the tool result.
- **Display.** The result renders in-thread through `rpgDiceToolRenderer`
  (`packages/client/src/features/rpg/lib/dice-tool-renderer.tsx:16-20`), drawn from the tool record, not from
  prose.
- **This path is verifiable,** because the record is the server's. The hole is the side door: the model can also
  write a `[dice: d20 → 20]` stamp in its prose, and that renders as the same chip.

## SillyTavern: the D&D Dice extension

Source: `github.com/SillyTavern/Extension-Dice` (`index.js`, `README.md`).

- **How the roll is made.** In the browser, with `SillyTavern.libs.droll.roll(value)` (`doDiceRoll`).
- **Where it goes.** Through the wand menu or `/roll`, it is posted as a small system message: "`<name>` rolls a
  `<formula>`. The result is: `<total>` (`<rolls>`)". The README: "Dice rolls are just for show and are not
  visible in AI prompts." `quiet=true` returns the value to the slash pipe instead.
- **The function tool.** `RollTheDice` is off by default. It returns the same sentence as a tool result, which
  does reach the model.
- **Verification.** None. The message is ordinary editable chat text, the roll runs on the client, and anyone can
  type the same sentence. ST is single-user, so nobody else is there to cheat.
- **Display.** A plain small system line, with no chip and no record.

## Marinara Engine: Game Mode dice

Source: `github.com/Pasta-Devs/Marinara-Engine`, `docs/game/dice-and-skill-checks.md`,
`packages/server/src/services/game/dice.service.ts` and `dice-rng.ts`, and
`packages/client/src/lib/game-dice-markers.ts`. "Marinara" here is Marinara Engine. Marinara's SillyTavern presets
(`spicymarinara.github.io`) are prompt presets and carry no roller.

### How the roll is made

- A player picks a die, and it is **queued as a chip, not rolled**. On send, Marinara rolls and appends
  `[dice: d20 = 14]` to the message ("The roll is queued, not sent yet … Send your message. Marinara rolls and
  adds the result"). The player never sees the number before committing.
- The RNG is `rollDieSecurely`, shared by browser and server. The header of `dice-rng.ts` says it deliberately
  avoids the macro engine's seeded randomness, because "that seed is derived from data the model can see".
- **GM rolls.** The GM asks with `[dice: 3d8+2]` in its narration, and the server supplies the numbers
  (`resolveGameDiceRequests`, `dice.service.ts:211-275`), or the GM calls the dice tool.

### Where it is stored

- The rolls are saved out of band on the turn's active swipe and shown in **Logs**. They survive a reroll.
- `game-dice-markers.ts` explains the design: the number in the prose is a bare number, and "the marker is
  therefore carried out of band, on the message extra". A record marks a number only when the match is
  unambiguous, and "a wrong match is worse than no match".

### Whether it can be faked

- **One-request mode.** The GM writes its outcome before any number exists. "Every number in the record is
  Marinara's. The roll, modifier, total and outcome are recomputed from the queue and your sheet. A mismatched
  number is replaced, and **Logs** says so." Its pool rules: values come out in order and never twice, and "a
  swipe, regenerate or continuation of the same turn faces the same values, so there is no rerolling for luck."
- **Outside pool mode,** a finished `[dice: NdM = T (…)]` record already in text is passed through unchanged as
  "a resolved record" (`dice.service.ts:241-270`). So a model can still write a finished-looking tag into its
  prose.
- I did not find whether a hand-typed tag in a player message renders as a verified card. Marinara has no
  multi-user rooms, so it has no member to defend against.

### Display

An animated card per roll, drawn from the stored record, plus a result banner for skill checks.

## Comparison

| | Who rolls | When the roller sees the number | Stored | Typed stamp renders as a roll | Model can fake one in prose |
| - | - | - | - | - | - |
| SillyTavern | client | before posting | chat text only | yes (it is the same text) | yes |
| Marinara Engine | client and server, secure RNG | after sending (queued chip) | on the swipe, out of band | not verified | yes, outside pool mode |
| Orbweaver today | server CSPRNG | before sending (stamp in the draft) | nowhere | yes | yes |

## Recommendation

A shared room needs a roll a member can trust, because the GM narrates the stamp as the outcome. Build these
four parts:

1. **Roll at send, Marinara's pattern.**
   - The composer queues dice requests (notation, optional ability) as chips, and the send verb takes them as a
     closed field on its params.
   - The send verb rolls with `ctx.randomInt`, using the same bounds and ability resolution `roll-dice.ts` uses
     now.
   - This ends roll-shopping, because the number exists only once the message is committed.
2. **Store the roll on the message, as server-written data.**
   - Add a closed `rolls` member on the user variant's `metadata` (`message_variants.metadata`, the
     `VariantMetadata` JSON column, `packages/db/src/schema/chat.ts:591`): notation, label, faces and total per
     roll.
   - No DDL migration is needed, only the type and its narrowing. No client input can author the field.
   - An edit keeps the field as it is; editing the text cannot change a roll.
3. **Render and read from the record.**
   - The model wire appends each roll's canonical stamp from `metadata.rolls`.
   - `playerRolledDice` reads `metadata.rolls`, not the text.
   - The chip renders from the record.
   - A `[dice: …]` in any text, member or model, renders as plain text. This is the item's own done line.
4. **Keep the stateless verb for non-message rolls.** The attribute-setup 4d6 rolls
   (`packages/client/src/features/rpg/components/rpg-attribute-setup.tsx:40`) write a sheet, not a message.

**Cost.** One send-param field, one metadata member, one wire-projection change, and a chip renderer keyed on the
record. The CT and the composed-root case in 3215's done line cover it: a typed stamp renders as plain text, and a
queued roll renders as a roll.

**Ruling.** Rolls in a shared room are verifiable: a chip means the server rolled it after the roller committed.
