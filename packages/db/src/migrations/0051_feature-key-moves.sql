-- Stored feature keys follow the route-keyed facts.
--
-- `samplerOrder` and `bannedStrings` are spelled `samplerOrderSpelling` and `bannedStringsSpelling`; `keepAlive` and
-- `numBatch` are route (api) features, no longer server features; `betaChatPath` is gone, because a second path of one
-- api is its own route with `path`. Each level's parse strips a key it does not know, so a row left in the old spelling
-- would read back silently without the value: the rows are rewritten here, and no read lifts the old spelling.
--
-- A route that named a beta chat path becomes two routes of one api: the base route, which carries no prefix
-- continuation and no strict tool input (the fields the beta path gated), and right after it the same route on the beta
-- path, chat completions only. A connection's declaration has no routes, so its beta path is dropped with the same two
-- facts stated for the base it now reaches.
--
-- Catalog snapshots stored before prices became one `pricing` block hold the old price fields; their parse strips them
-- and reads every model unpriced until the snapshot ages out. The old fields cannot be converted: they lack the
-- per-request fee whose presence makes a model unpriced. The router catalog and each endpoint model list are deleted, so
-- the next warm fetches them; a server's detect answer and its token lookups hold no price and stay.
UPDATE `user_connections`
SET `declared` = json_remove(json_set(`declared`, '$.features.samplerOrderSpelling', json_extract(`declared`, '$.features.samplerOrder')), '$.features.samplerOrder')
WHERE json_type(`declared`, '$.features.samplerOrder') IS NOT NULL;
--> statement-breakpoint
UPDATE `user_connections`
SET `declared` = json_remove(json_set(`declared`, '$.features.bannedStringsSpelling', json_extract(`declared`, '$.features.bannedStrings')), '$.features.bannedStrings')
WHERE json_type(`declared`, '$.features.bannedStrings') IS NOT NULL;
--> statement-breakpoint
UPDATE `user_connections`
SET `declared` = json_set(
  CASE
    WHEN json_extract(`declared`, '$.features.prefill') = 'prefix-flag' THEN json_set(json_remove(`declared`, '$.features.betaChatPath'), '$.features.prefill', 'uncarried')
    ELSE json_remove(`declared`, '$.features.betaChatPath')
  END,
  '$.features.strictJson',
  'never'
)
WHERE json_type(`declared`, '$.features.betaChatPath') IS NOT NULL;
--> statement-breakpoint
UPDATE `provider_rows`
SET `routes` = (
  SELECT json_group_array(json(`moved`.`route`) ORDER BY `moved`.`ord`, `moved`.`sub`)
  FROM (
    SELECT
      `r`.`key` AS `ord`,
      0 AS `sub`,
      CASE
        WHEN json_type(`r`.`value`, '$.features.betaChatPath') IS NULL THEN `r`.`value`
        WHEN json_extract(`r`.`value`, '$.features.prefill') = 'prefix-flag' THEN json_set(
          json_remove(`r`.`value`, '$.features.betaChatPath'),
          '$.features.prefill',
          'uncarried',
          '$.features.strictJson',
          'never'
        )
        ELSE json_set(json_remove(`r`.`value`, '$.features.betaChatPath'), '$.features.strictJson', 'never')
      END AS `route`
    FROM json_each(`provider_rows`.`routes`) AS `r`
    UNION ALL
    SELECT
      `r`.`key`,
      1,
      json_set(
        json_remove(`r`.`value`, '$.features.betaChatPath'),
        '$.path',
        json_extract(`r`.`value`, '$.features.betaChatPath'),
        '$.apis',
        json_array('chat-completions')
      )
    FROM json_each(`provider_rows`.`routes`) AS `r`
    WHERE json_type(`r`.`value`, '$.features.betaChatPath') IS NOT NULL
  ) AS `moved`
)
WHERE EXISTS (SELECT 1 FROM json_each(`provider_rows`.`routes`) AS `r` WHERE json_type(`r`.`value`, '$.features.betaChatPath') IS NOT NULL);
--> statement-breakpoint
UPDATE `provider_rows`
SET `routes` = (
  SELECT json_group_array(
    json(
      CASE
        WHEN json_type(`r`.`value`, '$.features.samplerOrder') IS NULL AND json_type(`r`.`value`, '$.features.bannedStrings') IS NULL THEN `r`.`value`
        ELSE json_set(
          `r`.`value`,
          '$.features',
          json(json_patch(
            json_remove(json_extract(`r`.`value`, '$.features'), '$.samplerOrder', '$.bannedStrings'),
            json_object(
              'samplerOrderSpelling', json_extract(`r`.`value`, '$.features.samplerOrder'),
              'bannedStringsSpelling', json_extract(`r`.`value`, '$.features.bannedStrings')
            )
          ))
        )
      END
    )
    ORDER BY `r`.`key`
  )
  FROM json_each(`provider_rows`.`routes`) AS `r`
)
WHERE EXISTS (
  SELECT 1 FROM json_each(`provider_rows`.`routes`) AS `r`
  WHERE json_type(`r`.`value`, '$.features.samplerOrder') IS NOT NULL OR json_type(`r`.`value`, '$.features.bannedStrings') IS NOT NULL
);
--> statement-breakpoint
UPDATE `provider_rows`
SET
  `routes` = (
    SELECT json_group_array(
      json_set(
        `r`.`value`,
        '$.features',
        json(json_patch(
          json_patch('{}', json_object('keepAlive', json_extract(`provider_rows`.`features`, '$.keepAlive'), 'numBatch', json_extract(`provider_rows`.`features`, '$.numBatch'))),
          coalesce(json_extract(`r`.`value`, '$.features'), '{}')
        ))
      )
      ORDER BY `r`.`key`
    )
    FROM json_each(`provider_rows`.`routes`) AS `r`
  ),
  `features` = NULLIF(json_remove(`features`, '$.keepAlive', '$.numBatch'), '{}')
WHERE json_type(`features`, '$.keepAlive') IS NOT NULL OR json_type(`features`, '$.numBatch') IS NOT NULL;
--> statement-breakpoint
DELETE FROM `settings`
WHERE `key` = 'catalog:openrouter'
  OR (`key` LIKE 'catalog:endpoint:%' AND `key` NOT LIKE '%#detect2' AND `key` NOT LIKE '%#tokens:%');
