PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_chat_generation_observations` (
	`chat_id` text NOT NULL,
	`turn_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`source_message_id` text,
	`source_variant_id` text,
	`funder_user_id` text NOT NULL,
	`connection_id` text,
	`model` text NOT NULL,
	`served_model` text,
	`provider` text NOT NULL,
	`route` text,
	`wire` text,
	`tokens_in` integer,
	`tokens_out` integer,
	`reasoning_tokens` integer,
	`cache_read_tokens` integer,
	`cache_write_tokens` integer,
	`token_provenance` text DEFAULT 'measured' NOT NULL,
	`token_details` text,
	`response_cache` text,
	`cost_usd` real,
	`cost_provenance` text NOT NULL,
	`cost_details` text,
	`context_window` integer,
	`max_output_tokens` integer,
	`model_calls` integer,
	`duration_api_ms` real,
	`ttft_ms` real,
	`finish_reason` text,
	`stop_reason` text,
	`terminal_reason` text,
	`generation_id` text,
	`observed_at` integer NOT NULL,
	PRIMARY KEY(`chat_id`, `turn_id`, `ordinal`),
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_variant_id`) REFERENCES `message_variants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`funder_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`connection_id`) REFERENCES `user_connections`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "chat_generation_observations_ordinal_check" CHECK(ordinal >= 0),
	CONSTRAINT "chat_generation_observations_source_shape" CHECK(source_variant_id is null or source_message_id is not null),
	CONSTRAINT "chat_generation_observations_wire_check" CHECK(wire is null or wire in ('openai-compat', 'anthropic-messages', 'google-generative-ai', 'agent-sdk', 'local-light')),
	CONSTRAINT "chat_generation_observations_route_or_wire" CHECK(route is not null or wire is not null),
	CONSTRAINT "chat_generation_observations_cost_provenance_check" CHECK(cost_provenance in ('measured', 'estimated', 'unrecorded')),
	CONSTRAINT "chat_generation_observations_token_provenance_check" CHECK(token_provenance in ('measured', 'estimated', 'unrecorded')),
	CONSTRAINT "chat_generation_observations_finish_reason_check" CHECK(finish_reason is null or finish_reason in ('stop', 'length', 'filter', 'tool', 'other'))
);
--> statement-breakpoint
INSERT INTO `__new_chat_generation_observations`("chat_id", "turn_id", "ordinal", "source_message_id", "source_variant_id", "funder_user_id", "connection_id", "model", "served_model", "provider", "route", "wire", "tokens_in", "tokens_out", "reasoning_tokens", "cache_read_tokens", "cache_write_tokens", "token_provenance", "token_details", "response_cache", "cost_usd", "cost_provenance", "cost_details", "context_window", "max_output_tokens", "model_calls", "duration_api_ms", "ttft_ms", "finish_reason", "stop_reason", "terminal_reason", "generation_id", "observed_at") SELECT "chat_id", "turn_id", "ordinal", "source_message_id", "source_variant_id", "funder_user_id", "connection_id", "model", "served_model", "provider", NULL, "wire", "tokens_in", "tokens_out", "reasoning_tokens", "cache_read_tokens", "cache_write_tokens", "token_provenance", "token_details", "response_cache", "cost_usd", "cost_provenance", "cost_details", "context_window", "max_output_tokens", "model_calls", "duration_api_ms", "ttft_ms", "finish_reason", "stop_reason", "terminal_reason", "generation_id", "observed_at" FROM `chat_generation_observations`;--> statement-breakpoint
DROP TABLE `chat_generation_observations`;--> statement-breakpoint
ALTER TABLE `__new_chat_generation_observations` RENAME TO `chat_generation_observations`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `chat_generation_observations_source_message_idx` ON `chat_generation_observations` (`source_message_id`);--> statement-breakpoint
CREATE INDEX `chat_generation_observations_source_variant_idx` ON `chat_generation_observations` (`source_variant_id`);--> statement-breakpoint
CREATE INDEX `chat_generation_observations_funder_idx` ON `chat_generation_observations` (`funder_user_id`,`observed_at`);--> statement-breakpoint
CREATE INDEX `chat_generation_observations_connection_idx` ON `chat_generation_observations` (`connection_id`);--> statement-breakpoint
-- Lane E leg 3: the data half of the next migration, for main to append after the generated DDL.
-- Part 1 (4836 Q7): stored connection declarations an earlier build wrote are rewritten to today's shape, so the read
-- parses them as written and lifts nothing.
-- Part 2 (4866): the DDL is generated from packages/db/src/schema/chat.ts (a nullable `route` JSON column, `wire` made
-- nullable, the wire CHECK kept for non-null values, and a CHECK that a row states a route or a wire). No route is
-- backfilled: an old row reads `route: null` and keeps its historic wire.

-- 4682 moved the flat image leaves of a generation declaration into their own `image` block; a stated block wins.
UPDATE `user_connections`
SET `declared` = json_remove(
  json_set(
    `declared`,
    '$.generation.image',
    json_patch(
      json_object(
        'edit', json(`declared` -> '$.generation.imageEdit'),
        'detail', json(`declared` -> '$.generation.imageDetail'),
        'sizes', json(`declared` -> '$.generation.imageSizes'),
        'aspectRatios', json(`declared` -> '$.generation.imageAspectRatios')
      ),
      coalesce(`declared` -> '$.generation.image', '{}')
    )
  ),
  '$.generation.imageEdit',
  '$.generation.imageDetail',
  '$.generation.imageSizes',
  '$.generation.imageAspectRatios'
)
WHERE json_type(`declared`, '$.generation.imageEdit') IS NOT NULL
   OR json_type(`declared`, '$.generation.imageDetail') IS NOT NULL
   OR json_type(`declared`, '$.generation.imageSizes') IS NOT NULL
   OR json_type(`declared`, '$.generation.imageAspectRatios') IS NOT NULL;
--> statement-breakpoint
-- A flat leaf the row never stated entered the block as null; it stays absent. Removing a path that is not there is a
-- no-op, so each leaf names its own path only when it holds null.
UPDATE `user_connections`
SET `declared` = json_remove(
  `declared`,
  iif(json_type(`declared`, '$.generation.image.edit') = 'null', '$.generation.image.edit', '$.generation.image.__absent'),
  iif(json_type(`declared`, '$.generation.image.detail') = 'null', '$.generation.image.detail', '$.generation.image.__absent'),
  iif(json_type(`declared`, '$.generation.image.sizes') = 'null', '$.generation.image.sizes', '$.generation.image.__absent'),
  iif(json_type(`declared`, '$.generation.image.aspectRatios') = 'null', '$.generation.image.aspectRatios', '$.generation.image.__absent')
)
WHERE json_type(`declared`, '$.generation.image') = 'object';
--> statement-breakpoint
-- 4660 turned `structured` from one boolean into the carriers a route accepts: true meant a schema-constrained reply.
UPDATE `user_connections`
SET `declared` = json_set(
  `declared`,
  '$.generation.output.structured',
  CASE json_type(`declared`, '$.generation.output.structured') WHEN 'true' THEN json_array('schema') ELSE json_array() END
)
WHERE json_type(`declared`, '$.generation.output.structured') IN ('true', 'false');
--> statement-breakpoint
-- The estimate marks the fact record replaced; the embedding and rerank blocks are strict.
UPDATE `user_connections`
SET `declared` = json_remove(
  `declared`,
  '$.embedding.windowEstimated',
  '$.embedding.dimsEstimated',
  '$.rerank.windowEstimated',
  '$.rerank.dimsEstimated'
)
WHERE json_type(`declared`, '$.embedding.windowEstimated') IS NOT NULL
   OR json_type(`declared`, '$.embedding.dimsEstimated') IS NOT NULL
   OR json_type(`declared`, '$.rerank.windowEstimated') IS NOT NULL
   OR json_type(`declared`, '$.rerank.dimsEstimated') IS NOT NULL;
--> statement-breakpoint
-- A declared path must be a plain path (`DECLARED_PATH_RE` in packages/contracts/src/inference/features.ts): one or more
-- `/segment` parts of [A-Za-z0-9_.~!$&'()*+,;=:-], no `.` or `..` segment, an optional trailing slash. One an earlier
-- build stored outside that is dropped, so the row falls back to its provider's own path. The sleep pair goes as one.
UPDATE `user_connections`
SET `declared` = json_remove(`declared`, '$.features.keyCheckPath')
WHERE json_type(`declared`, '$.features.keyCheckPath') IS NOT NULL
  AND (
    json_type(`declared`, '$.features.keyCheckPath') <> 'text'
    OR json_extract(`declared`, '$.features.keyCheckPath') NOT GLOB '/?*'
    OR json_extract(`declared`, '$.features.keyCheckPath') GLOB '*[^A-Za-z0-9_.~!$&''()*+,;=:/-]*'
    OR json_extract(`declared`, '$.features.keyCheckPath') GLOB '*//*'
    OR json_extract(`declared`, '$.features.keyCheckPath') GLOB '*/./*'
    OR json_extract(`declared`, '$.features.keyCheckPath') GLOB '*/../*'
    OR json_extract(`declared`, '$.features.keyCheckPath') GLOB '*/.'
    OR json_extract(`declared`, '$.features.keyCheckPath') GLOB '*/..'
  );
--> statement-breakpoint
UPDATE `user_connections`
SET `declared` = json_remove(`declared`, '$.features.rerankPath')
WHERE json_type(`declared`, '$.features.rerankPath') IS NOT NULL
  AND (
    json_type(`declared`, '$.features.rerankPath') <> 'text'
    OR json_extract(`declared`, '$.features.rerankPath') NOT GLOB '/?*'
    OR json_extract(`declared`, '$.features.rerankPath') GLOB '*[^A-Za-z0-9_.~!$&''()*+,;=:/-]*'
    OR json_extract(`declared`, '$.features.rerankPath') GLOB '*//*'
    OR json_extract(`declared`, '$.features.rerankPath') GLOB '*/./*'
    OR json_extract(`declared`, '$.features.rerankPath') GLOB '*/../*'
    OR json_extract(`declared`, '$.features.rerankPath') GLOB '*/.'
    OR json_extract(`declared`, '$.features.rerankPath') GLOB '*/..'
  );
--> statement-breakpoint
UPDATE `user_connections`
SET `declared` = json_remove(`declared`, '$.features.sleep')
WHERE json_type(`declared`, '$.features.sleep') IS NOT NULL
  AND (
    json_type(`declared`, '$.features.sleep') <> 'object'
    OR EXISTS (
      SELECT 1
      FROM (
        SELECT json_extract(`declared`, '$.features.sleep.isSleepingPath') AS `p`, json_type(`declared`, '$.features.sleep.isSleepingPath') AS `t`
        UNION ALL
        SELECT json_extract(`declared`, '$.features.sleep.wakePath'), json_type(`declared`, '$.features.sleep.wakePath')
      )
      WHERE `t` IS NOT 'text'
        OR `p` NOT GLOB '/?*'
        OR `p` GLOB '*[^A-Za-z0-9_.~!$&''()*+,;=:/-]*'
        OR `p` GLOB '*//*'
        OR `p` GLOB '*/./*'
        OR `p` GLOB '*/../*'
        OR `p` GLOB '*/.'
        OR `p` GLOB '*/..'
    )
  );
--> statement-breakpoint
-- The summarize fan-out is capped at `SUMMARIZE_CONCURRENCY_MAX` (32); a larger cap an earlier build stored is clamped.
UPDATE `user_connections`
SET `declared` = json_set(`declared`, '$.features.concurrency.summarize', 32)
WHERE json_type(`declared`, '$.features.concurrency.summarize') = 'integer'
  AND json_extract(`declared`, '$.features.concurrency.summarize') > 32;
