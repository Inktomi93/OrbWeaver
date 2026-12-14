import type { RpgRuleset } from "@orb/contracts/rpg";
import { toError } from "@orb/kit/error-message";
import type { ChatId } from "@orb/kit/ids";
import type { OrbSeedHandle } from "#src/lib/agent-bridge-handles.ts";
import { surfaceDeferredFailure } from "#src/lib/deferred-failure.ts";

type SeedStep = () => Promise<void>;
// What `__orb.seed.game` resolves with: the handle's own result, which snap and browser agents read.
type GameSeedResult = Awaited<ReturnType<OrbSeedHandle["game"]>>;

function assertSeedMatches(expectedRuleset: RpgRuleset, expectedTitle: string, ruleset: RpgRuleset, title: string): void {
  if (expectedRuleset !== ruleset || expectedTitle !== title) {
    throw new Error(`__orb.seed: unfinished ${expectedRuleset} seed must be retried before starting ${ruleset}`);
  }
}

class GameSeedFlight {
  readonly ruleset: RpgRuleset;
  readonly title: string;
  readonly promise: Promise<GameSeedResult>;

  constructor(ruleset: RpgRuleset, title: string, promise: Promise<GameSeedResult>) {
    this.ruleset = ruleset;
    this.title = title;
    this.promise = promise;
  }

  assertMatches(ruleset: RpgRuleset, title: string): void {
    assertSeedMatches(this.ruleset, this.title, ruleset, title);
  }
}

/** Owns a first or resumed seed before its first await. Matching callers join the owned promise; a
 * different request cannot pass the unfinished-seed boundary while chat prerequisites are in flight. */
export class GameSeedFlights {
  private inFlight: GameSeedFlight | null = null;

  run(ruleset: RpgRuleset, title: string, start: () => Promise<GameSeedResult>): Promise<GameSeedResult> {
    if (this.inFlight !== null) {
      try {
        this.inFlight.assertMatches(ruleset, title);
      } catch (error) {
        return Promise.reject(toError(error));
      }
      return this.inFlight.promise;
    }

    const result = Promise.withResolvers<GameSeedResult>();
    const flight = new GameSeedFlight(ruleset, title, result.promise);
    this.inFlight = flight;
    // The caller awaits `flight.promise` and owns its failure; the slot frees once it settles either way.
    Promise.allSettled([flight.promise])
      .then(() => this.release(flight))
      .catch(surfaceDeferredFailure);
    // feeds the deferred's resolve/reject, which settles `result.promise` — the same object as the returned `flight.promise` the caller awaits. Ends if `result`/`flight.promise` stop being the same object.
    void Promise.resolve().then(start).then(result.resolve, result.reject);
    return flight.promise;
  }

  private release(flight: GameSeedFlight): void {
    if (this.inFlight === flight) {
      this.inFlight = null;
    }
  }
}

/** Advances only after a write resolves, so a deterministic failure-before-commit resumes at that exact
 * door instead of minting another room and orphaning the partial one. */
export class PendingGameSeed {
  readonly ruleset: RpgRuleset;
  readonly title: string;
  readonly chatId: ChatId;

  private finishInFlight: Promise<void> | null = null;
  private nextStep = 0;
  private readonly steps: readonly SeedStep[];

  constructor(ruleset: RpgRuleset, title: string, chatId: ChatId, steps: readonly SeedStep[]) {
    this.ruleset = ruleset;
    this.title = title;
    this.chatId = chatId;
    this.steps = steps;
  }

  assertMatches(ruleset: RpgRuleset, title: string): void {
    assertSeedMatches(this.ruleset, this.title, ruleset, title);
  }

  releaseOwnership(current: PendingGameSeed | null): PendingGameSeed | null {
    return current === this ? null : current;
  }

  finish(): Promise<void> {
    this.finishInFlight ??= this.advance();
    return this.finishInFlight;
  }

  private async advance(): Promise<void> {
    try {
      await this.steps.slice(this.nextStep).reduce<Promise<void>>(
        (chain, step) =>
          chain.then(step).then(() => {
            this.nextStep += 1;
          }),
        Promise.resolve(),
      );
    } finally {
      this.finishInFlight = null;
    }
  }
}
