-- Restore `plugins.manifest.providers` to a JSON array where 0007_retire-agent-task stored it as a JSON string.
-- SQLite 3.54.1 returns a scalar subquery's result as plain text with no JSON subtype, so 0007's
-- `json_set(manifest, '$.providers', (SELECT json_group_array(...)))` wrote the list as a quoted string on any
-- database that ran 0007 under it. A row 0007 wrote under an earlier SQLite already holds an array and is not touched.
UPDATE plugins SET manifest = json_set(manifest, '$.providers', json(json_extract(manifest, '$.providers')))
WHERE json_valid(manifest)
 AND json_type(manifest, '$.providers') = 'text'
 AND json_valid(json_extract(manifest, '$.providers'))
 AND json_type(json_extract(manifest, '$.providers')) = 'array';
