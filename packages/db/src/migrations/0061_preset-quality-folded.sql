PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_presets` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`config` text NOT NULL,
	`schema_version` integer DEFAULT 9 NOT NULL,
	`forked_from` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`forked_from`) REFERENCES `presets`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_presets`("id", "owner_id", "name", "kind", "config", "schema_version", "forked_from", "created_at", "updated_at") SELECT "id", "owner_id", "name", "kind", "config", "schema_version", "forked_from", "created_at", "updated_at" FROM `presets`;--> statement-breakpoint
DROP TABLE `presets`;--> statement-breakpoint
ALTER TABLE `__new_presets` RENAME TO `presets`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `presets_owner_idx` ON `presets` (`owner_id`);--> statement-breakpoint
CREATE INDEX `presets_owner_forked_from_idx` ON `presets` (`owner_id`,`forked_from`);--> statement-breakpoint
CREATE INDEX `presets_forked_from_idx` ON `presets` (`forked_from`);--> statement-breakpoint
-- The quality dial is retired. A variant's recorded params that carry one fold it into the effort and temperature it
-- supplied, each only where the params state none (absent or null), as the preset lift does; then the key is dropped.
UPDATE `message_variants`
SET `params` = json_set(`params`, '$.effort', CASE json_extract(`params`, '$.quality') WHEN 'fast' THEN 'minimal' WHEN 'balanced' THEN 'medium' ELSE 'high' END)
WHERE json_valid(`params`)
  AND json_extract(`params`, '$.quality') IN ('fast', 'balanced', 'deep')
  AND coalesce(json_type(`params`, '$.effort'), 'null') = 'null';
--> statement-breakpoint
UPDATE `message_variants`
SET `params` = json_set(`params`, '$.temperature', CASE json_extract(`params`, '$.quality') WHEN 'fast' THEN 0.5 WHEN 'balanced' THEN 0.7 ELSE 1 END)
WHERE json_valid(`params`)
  AND json_extract(`params`, '$.quality') IN ('fast', 'balanced', 'deep')
  AND coalesce(json_type(`params`, '$.temperature'), 'null') = 'null';
--> statement-breakpoint
UPDATE `message_variants`
SET `params` = json_remove(`params`, '$.quality')
WHERE json_valid(`params`)
  AND json_type(`params`, '$.quality') IS NOT NULL;
