PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_buddy_hatch_rows` (
	`owner_user_id` text NOT NULL,
	`row` text NOT NULL,
	`sheet_asset_id` text,
	`mirrored` integer NOT NULL,
	`drawn_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`owner_user_id`, `row`),
	FOREIGN KEY (`owner_user_id`) REFERENCES `buddy_hatch_runs`(`owner_user_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sheet_asset_id`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "buddy_hatch_rows_row_check" CHECK(row in ('idle', 'running-right', 'running-left', 'waving', 'jumping', 'failed', 'waiting', 'running', 'review', 'sleeping', 'eating', 'sitting')),
	CONSTRAINT "buddy_hatch_rows_shape_check" CHECK("__new_buddy_hatch_rows"."mirrored" = ("__new_buddy_hatch_rows"."sheet_asset_id" is null))
);
--> statement-breakpoint
INSERT INTO `__new_buddy_hatch_rows`("owner_user_id", "row", "sheet_asset_id", "mirrored", "drawn_at") SELECT "owner_user_id", "row", "sheet_asset_id", "mirrored", "drawn_at" FROM `buddy_hatch_rows`;--> statement-breakpoint
DROP TABLE `buddy_hatch_rows`;--> statement-breakpoint
ALTER TABLE `__new_buddy_hatch_rows` RENAME TO `buddy_hatch_rows`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `buddy_hatch_rows_sheet_asset_idx` ON `buddy_hatch_rows` (`sheet_asset_id`);