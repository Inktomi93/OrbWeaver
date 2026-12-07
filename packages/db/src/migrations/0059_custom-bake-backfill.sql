-- A Custom connection states what the old `custom-openai` row baked for it.
--
-- The row no longer states the template thinking switch, the image embed route, the template error spelling or the vLLM
-- sampler set, so a connection made before relied on values it never saved. Each is written onto the connection's own
-- declaration where it states none of its own: the server's `imageEmbedApi` and `errorSpellings`, `thinkingOff` on both of
-- the row's route keys (its chat-completions route and the route as a whole), and the vLLM chat sampler set as
-- `generation.sampling` when the declaration is for a generation model and holds no sampling. A connection that states its
-- own routes (`ownRoutes`) is new and is left as written.
WITH
  `custom` AS (
    SELECT `id`, coalesce(`declared`, '{}') AS `d`
    FROM `user_connections`
    WHERE `provider_id` = 'custom-openai' AND json_type(coalesce(`declared`, '{}'), '$.ownRoutes') IS NULL
  ),
  `route_apis`(`api`) AS (VALUES ('chat-completions'), (NULL)),
  `own` AS (
    SELECT
      `c`.`id`,
      `a`.`api`,
      (
        SELECT `r`.`value`
        FROM json_each(`c`.`d`, '$.routes') AS `r`
        WHERE json_extract(`r`.`value`, '$.route.wire') = 'openai-compat'
          AND json_extract(`r`.`value`, '$.route.api') IS `a`.`api`
          AND json_extract(`r`.`value`, '$.route.path') IS NULL
        LIMIT 1
      ) AS `entry`
    FROM `custom` AS `c`, `route_apis` AS `a`
  ),
  `route_entries` AS (
    SELECT
      `id`,
      json_set(
        coalesce(`entry`, '{}'),
        '$.route', json_object('wire', 'openai-compat', 'api', `api`, 'path', NULL),
        '$.features', json_patch('{"thinkingOff":"chat_template_kwargs"}', coalesce(json_extract(`entry`, '$.features'), '{}'))
      ) AS `entry`
    FROM `own`
    UNION ALL
    SELECT `c`.`id`, `r`.`value`
    FROM `custom` AS `c`, json_each(`c`.`d`, '$.routes') AS `r`
    WHERE NOT (
      json_extract(`r`.`value`, '$.route.wire') = 'openai-compat'
      AND json_extract(`r`.`value`, '$.route.path') IS NULL
      AND (json_extract(`r`.`value`, '$.route.api') IS NULL OR json_extract(`r`.`value`, '$.route.api') = 'chat-completions')
    )
  ),
  `routes` AS (
    SELECT `id`, json_group_array(json(`entry`)) AS `routes` FROM `route_entries` GROUP BY `id`
  )
UPDATE `user_connections`
SET `declared` = (
  SELECT json_set(
    CASE
      WHEN (json_extract(`c`.`d`, '$.kind') IS NULL OR json_extract(`c`.`d`, '$.kind') = 'generation')
        AND json_type(`c`.`d`, '$.generation.sampling') IS NULL
      THEN json_set(
        `c`.`d`,
        '$.generation',
        json_set(
          coalesce(json_extract(`c`.`d`, '$.generation'), '{}'),
          '$.sampling',
          json('{"temperature":{"min":0,"max":2},"topP":{"min":0.01,"max":1},"topK":{"min":0,"max":200},"minP":{"min":0,"max":1},"repetitionPenalty":{"min":0.01,"max":2},"frequencyPenalty":{"min":-2,"max":2},"presencePenalty":{"min":-2,"max":2},"seed":true,"stop":true,"logitBias":true}')
        )
      )
      ELSE `c`.`d`
    END,
    '$.server', json_patch('{"imageEmbedApi":"vllm-messages","errorSpellings":["chat-template-roles"]}', coalesce(json_extract(`c`.`d`, '$.server'), '{}')),
    '$.routes', json(`r`.`routes`)
  )
  FROM `custom` AS `c` JOIN `routes` AS `r` ON `r`.`id` = `c`.`id`
  WHERE `c`.`id` = `user_connections`.`id`
)
WHERE `id` IN (SELECT `id` FROM `custom`);
