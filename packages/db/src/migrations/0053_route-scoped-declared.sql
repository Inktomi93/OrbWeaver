-- A connection's route facts move onto route entries keyed by the route they hold for.
--
-- `declared.features` splits by level: the server's own features go to `declared.server`, and the api features (the
-- price among them) go to an entry per route. The `extras` column and the `includeBody` and `excludeBody` members of
-- `transport` go to the same entries; `transport` keeps its headers and its reply map. A connection's old facts held on
-- every route it offers, so each moved part is copied to every route key of the connection's row, and every route
-- reads what it read before. A route key is a route's wire and path with one of its chat apis, or with no api where the
-- route serves a task that names none (an embedding or an image).
--
-- A built-in row's routes are listed here, as this build ships them; an admin row's routes are read from its
-- `provider_rows` row, and a plugin row's from the one definition the connection owner's claim names, where a route
-- with no `serves` serves its wire's tasks. A connection whose row is gone keeps its server features and loses the
-- rest: no route of it can resolve.
WITH
  `builtin_keys`(`provider_id`, `wire`, `api`, `path`) AS (
    VALUES
    ('google', 'google-generative-ai', 'google-generative-ai', NULL),
    ('google', 'google-generative-ai', NULL, NULL),
    ('openrouter', 'openai-compat', 'chat-completions', NULL),
    ('openrouter', 'openai-compat', NULL, NULL),
    ('anthropic', 'anthropic-messages', 'anthropic-messages', NULL),
    ('claude-sub', 'agent-sdk', 'agent-sdk', NULL),
    ('claude-api', 'agent-sdk', 'agent-sdk', NULL),
    ('openai', 'openai-compat', 'chat-completions', NULL),
    ('openai', 'openai-compat', NULL, NULL),
    ('openai', 'openai-compat', 'responses', NULL),
    ('nanogpt', 'openai-compat', 'chat-completions', NULL),
    ('nanogpt', 'openai-compat', NULL, NULL),
    ('literouter', 'openai-compat', 'chat-completions', NULL),
    ('literouter', 'openai-compat', NULL, NULL),
    ('deepseek', 'openai-compat', 'chat-completions', NULL),
    ('deepseek', 'openai-compat', 'chat-completions', '/beta'),
    ('deepseek', 'openai-compat', 'responses', NULL),
    ('deepseek', 'anthropic-messages', 'anthropic-messages', '/anthropic'),
    ('vllm', 'openai-compat', 'chat-completions', NULL),
    ('vllm', 'openai-compat', NULL, NULL),
    ('vllm', 'openai-compat', 'responses', NULL),
    ('vllm', 'anthropic-messages', 'anthropic-messages', NULL),
    ('lm-studio', 'openai-compat', 'chat-completions', NULL),
    ('lm-studio', 'openai-compat', NULL, NULL),
    ('lm-studio', 'openai-compat', 'responses', NULL),
    ('lm-studio', 'anthropic-messages', 'anthropic-messages', NULL),
    ('ollama', 'openai-compat', 'chat-completions', NULL),
    ('ollama', 'openai-compat', NULL, NULL),
    ('ollama', 'openai-compat', 'responses', NULL),
    ('ollama', 'anthropic-messages', 'anthropic-messages', NULL),
    ('llama-cpp', 'openai-compat', 'chat-completions', NULL),
    ('llama-cpp', 'openai-compat', NULL, NULL),
    ('llama-cpp', 'openai-compat', 'responses', NULL),
    ('llama-cpp', 'anthropic-messages', 'anthropic-messages', NULL),
    ('koboldcpp', 'openai-compat', 'chat-completions', NULL),
    ('koboldcpp', 'openai-compat', NULL, NULL),
    ('koboldcpp', 'openai-compat', 'responses', NULL),
    ('koboldcpp', 'anthropic-messages', 'anthropic-messages', NULL),
    ('custom-openai', 'openai-compat', 'chat-completions', NULL),
    ('custom-openai', 'openai-compat', NULL, NULL),
    ('local-light', 'local-light', NULL, NULL)
  ),
  `stored_routes` AS (
    SELECT
      `pr`.`id` AS `provider_id`,
      `pc`.`owner_id`,
      `r`.`value` AS `route`,
      json_extract(`r`.`value`, '$.wire') AS `wire`,
      json_extract(`r`.`value`, '$.path') AS `path`,
      CASE
        WHEN json_type(`r`.`value`, '$.serves') IS NULL THEN json_extract(`r`.`value`, '$.wire') <> 'local-light'
        ELSE EXISTS (SELECT 1 FROM json_each(`r`.`value`, '$.serves') AS `s` WHERE `s`.`value` IN ('chat', 'summarize', 'structured', 'buddy'))
      END AS `serves_chat`,
      json_extract(`r`.`value`, '$.wire') IN ('openai-compat', 'google-generative-ai', 'local-light') AND (
        json_type(`r`.`value`, '$.serves') IS NULL
        OR EXISTS (SELECT 1 FROM json_each(`r`.`value`, '$.serves') AS `s` WHERE `s`.`value` IN ('embed', 'imageEmbed', 'rerank', 'generateImage'))
      ) AS `serves_chatless`
    FROM `provider_rows` AS `pr`
    LEFT JOIN `plugin_provider_claims` AS `pc`
      ON `pr`.`origin_kind` = 'plugin' AND `pc`.`provider_id` = `pr`.`id` AND `pc`.`definition_hash` = `pr`.`definition_hash`,
      json_each(`pr`.`routes`) AS `r`
    WHERE `pr`.`origin_kind` = 'admin' OR `pc`.`owner_id` IS NOT NULL
  ),
  `route_keys` AS (
    SELECT `provider_id`, NULL AS `owner_id`, `wire`, `api`, `path` FROM `builtin_keys`
    UNION
    SELECT `sr`.`provider_id`, `sr`.`owner_id`, `sr`.`wire`, `a`.`value`, `sr`.`path`
    FROM `stored_routes` AS `sr`, json_each(`sr`.`route`, '$.apis') AS `a`
    WHERE `sr`.`serves_chat`
    UNION
    SELECT `sr`.`provider_id`, `sr`.`owner_id`, `sr`.`wire`, NULL, `sr`.`path`
    FROM `stored_routes` AS `sr`
    WHERE `sr`.`serves_chatless` OR json_array_length(`sr`.`route`, '$.apis') = 0
  ),
  `moved` AS (
    SELECT
      `c`.`id`,
      (SELECT json_group_object(`f`.`key`, CASE `f`.`type` WHEN 'true' THEN json('true') WHEN 'false' THEN json('false') ELSE `f`.`value` END) FROM json_each(`c`.`declared`, '$.features') AS `f` WHERE `f`.`key` IN ('modelInfoApi', 'catalogReader', 'detectServer', 'keyCheckPath', 'forbiddenIsNotCredentialVerdict', 'rerankPath', 'rerankRequest', 'sleep', 'concurrency', 'embedBatch', 'requestTimeoutMs', 'responseReplay', 'creditsPath', 'errorSpellings', 'upstreamEcho', 'imageEmbedApi')) AS `server`,
      (SELECT json_group_object(`f`.`key`, CASE `f`.`type` WHEN 'true' THEN json('true') WHEN 'false' THEN json('false') ELSE `f`.`value` END) FROM json_each(`c`.`declared`, '$.features') AS `f` WHERE `f`.`key` NOT IN ('modelInfoApi', 'catalogReader', 'detectServer', 'keyCheckPath', 'forbiddenIsNotCredentialVerdict', 'rerankPath', 'rerankRequest', 'sleep', 'concurrency', 'embedBatch', 'requestTimeoutMs', 'responseReplay', 'creditsPath', 'errorSpellings', 'upstreamEcho', 'imageEmbedApi')) AS `api`,
      (SELECT json_group_object(`t`.`key`, CASE `t`.`type` WHEN 'true' THEN json('true') WHEN 'false' THEN json('false') ELSE `t`.`value` END) FROM json_each(`c`.`transport`) AS `t` WHERE `t`.`key` IN ('includeBody', 'excludeBody')) AS `body`,
      (SELECT json_group_object(`t`.`key`, CASE `t`.`type` WHEN 'true' THEN json('true') WHEN 'false' THEN json('false') ELSE `t`.`value` END) FROM json_each(`c`.`transport`) AS `t` WHERE `t`.`key` NOT IN ('includeBody', 'excludeBody')) AS `kept`,
      `c`.`extras`
    FROM `user_connections` AS `c`
    WHERE json_type(`c`.`declared`, '$.features') IS NOT NULL
      OR `c`.`extras` IS NOT NULL
      OR json_type(`c`.`transport`, '$.includeBody') IS NOT NULL
      OR json_type(`c`.`transport`, '$.excludeBody') IS NOT NULL
  ),
  `entries` AS (
    SELECT
      `m`.`id`,
      `m`.`server`,
      `m`.`kept`,
      `m`.`body`,
      (
        SELECT json_group_array(
          json(json_remove(
            json_object(
              'route', json_object('wire', `k`.`wire`, 'api', `k`.`api`, 'path', `k`.`path`),
              'features', json(`m`.`api`),
              'extras', json(`m`.`extras`),
              'transport', json(`m`.`body`)
            ),
            CASE WHEN `m`.`api` = '{}' THEN '$.features' ELSE '$.kept' END,
            CASE WHEN `m`.`extras` IS NULL THEN '$.extras' ELSE '$.kept' END,
            CASE WHEN `m`.`body` = '{}' THEN '$.transport' ELSE '$.kept' END
          ))
        )
        FROM `route_keys` AS `k`, `user_connections` AS `c`
        WHERE `c`.`id` = `m`.`id` AND `k`.`provider_id` = `c`.`provider_id` AND (`k`.`owner_id` IS NULL OR `k`.`owner_id` = `c`.`owner_id`)
      ) AS `routes`,
      `m`.`api` <> '{}' OR `m`.`extras` IS NOT NULL OR `m`.`body` <> '{}' AS `has_entry`
    FROM `moved` AS `m`
  )
UPDATE `user_connections`
SET
  `declared` = (
    SELECT NULLIF(
      json_remove(
        json_set(coalesce(`user_connections`.`declared`, '{}'), '$.server', json(`e`.`server`), '$.routes', json(`e`.`routes`)),
        '$.features',
        CASE WHEN `e`.`server` = '{}' THEN '$.server' ELSE '$.features' END,
        CASE WHEN NOT `e`.`has_entry` OR `e`.`routes` = '[]' THEN '$.routes' ELSE '$.features' END
      ),
      '{}'
    )
    FROM `entries` AS `e`
    WHERE `e`.`id` = `user_connections`.`id`
  ),
  -- A transport that held no body pair keeps its stored bytes, `{}` included, so its embed fingerprint holds.
  `transport` = (
    SELECT CASE WHEN `e`.`body` = '{}' THEN `user_connections`.`transport` ELSE NULLIF(`e`.`kept`, '{}') END
    FROM `entries` AS `e`
    WHERE `e`.`id` = `user_connections`.`id`
  )
WHERE `id` IN (SELECT `id` FROM `entries`);
--> statement-breakpoint
ALTER TABLE `user_connections` DROP COLUMN `extras`;
