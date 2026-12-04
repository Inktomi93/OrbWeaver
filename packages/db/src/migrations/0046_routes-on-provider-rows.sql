-- A provider row becomes a server with routes.
--
-- `wire`, `dialect`, `apis` and `serves` collapse into one `routes` JSON document, and every existing row becomes
-- exactly one route, so a shipped row and an installed plugin manifest keep parsing through the same canonical document.
--
-- The row's single `features` block is copied whole onto BOTH the row level and the route, never split here. The split
-- belongs to `splitEndpointFeatures` and the two strip-mode level schemas in `packages/contracts/src/inference/`: the
-- stored-row read parses each level with its own schema, which keeps only that level's leaves, so this file holds no
-- copy of either key set to fall out of step with them. Boot then rehashes every definition and rewrites each row as
-- its canonical document, which repairs both the duplicated leaves and the stale `definition_hash` values.
--
-- The transform is here rather than in TypeScript because the schema makes `routes` NOT NULL, and a plain column copy
-- would leave every existing row null.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_provider_rows` (
	`id` text NOT NULL,
	`label` text NOT NULL,
	`auth` text NOT NULL,
	`base_url` text,
	`catalog` text NOT NULL,
	`metered` integer NOT NULL,
	`docs_url` text,
	`features` text,
	`routes` text NOT NULL,
	`definition_hash` text NOT NULL,
	`origin_kind` text NOT NULL,
	`origin_user_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`id`, `definition_hash`),
	FOREIGN KEY (`origin_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "provider_rows_auth_check" CHECK(auth in ('apiKey', 'oauthToken', 'endpoint', 'none')),
	CONSTRAINT "provider_rows_catalog_check" CHECK(catalog in ('url', 'builtin')),
	CONSTRAINT "provider_rows_origin_kind_check" CHECK(origin_kind in ('plugin', 'admin')),
	CONSTRAINT "provider_rows_origin_shape_check" CHECK((origin_kind = 'plugin' and origin_user_id is null) or origin_kind = 'admin'),
	CONSTRAINT "provider_rows_namespace_check" CHECK((origin_kind = 'plugin') = (substr(id, 1, 7) = 'plugin:'))
);
--> statement-breakpoint
INSERT INTO `__new_provider_rows` (
  "id", "label", "auth", "base_url", "catalog", "metered", "docs_url",
  "features", "routes", "definition_hash", "origin_kind", "origin_user_id", "created_at"
)
SELECT
  "id", "label", "auth", "base_url", "catalog", "metered", "docs_url",
  "flat_features",
  json_array(
    json_patch(
      json_patch(
        json_patch(
          json_object('wire', "wire", 'apis', json("apis")),
          CASE WHEN "dialect" IS NULL THEN '{}' ELSE json_object('dialect', "dialect") END
        ),
        CASE WHEN "serves" IS NULL THEN '{}' ELSE json_object('serves', json("serves")) END
      ),
      CASE WHEN "flat_features" IS NULL THEN '{}' ELSE json_object('features', json("flat_features")) END
    )
  ),
  "definition_hash", "origin_kind", "origin_user_id", "created_at"
FROM (
  SELECT p.*, NULLIF(p."features", '{}') AS "flat_features"
  FROM `provider_rows` AS p
);
--> statement-breakpoint
DROP TABLE `provider_rows`;--> statement-breakpoint
ALTER TABLE `__new_provider_rows` RENAME TO `provider_rows`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `provider_rows_admin_id_unique` ON `provider_rows` (`id`) WHERE "provider_rows"."origin_kind" = 'admin';--> statement-breakpoint
CREATE INDEX `provider_rows_origin_user_idx` ON `provider_rows` (`origin_user_id`);
