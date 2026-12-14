// Same module, one climb: relative.
probe("packages/client/src/features/chat/components/header.tsx", "packages/client/src/features/chat/lib/chat-surface-names.ts", '{"imports":{"#*":"./src/*/index.ts","#src/*":"./src/*"}}');
// Same module, same directory: relative.
probe("packages/client/src/features/chat/lib/a.ts", "packages/client/src/features/chat/lib/b.ts", '{"imports":{"#*":"./src/*/index.ts","#src/*":"./src/*"}}');
// Same module, two climbs: #src/.
probe("packages/client/src/features/presets/components/sections/body.tsx", "packages/client/src/features/presets/lib/preset-names.ts", '{"imports":{"#*":"./src/*/index.ts","#src/*":"./src/*"}}');
// Another module's internal file, at any climb: the shallowest front door that carries the import, never a path.
probe("packages/client/src/features/presets/body.tsx", "packages/client/src/features/chat/lib/chat-surface-names.ts", '{"imports":{"#*":"./src/*/index.ts","#src/*":"./src/*"}}', "packages/client/src/features/chat/index.ts");
probe("packages/client/src/features/presets/components/body.tsx", "packages/client/src/lib/preset-names.ts", '{"imports":{"#*":"./src/*/index.ts","#src/*":"./src/*"}}', "packages/client/src/lib/index.ts");
probe("packages/client/src/features/presets/components/body.tsx", "packages/client/src/features/chat/lib/names.ts", '{"imports":{"#*":"./src/*/index.ts","#src/*":"./src/*"}}', "packages/client/src/features/chat/lib/index.ts");
// No front door carries it: refused.
probe("packages/client/src/features/presets/components/body.tsx", "packages/client/src/features/chat/lib/names.ts", '{"imports":{"#*":"./src/*/index.ts","#src/*":"./src/*"}}');
// Another module's index, one climb: relative; deeper: its front door.
probe("packages/client/src/features/presets/body.tsx", "packages/client/src/features/chat/index.ts", '{"imports":{"#*":"./src/*/index.ts","#src/*":"./src/*"}}');
probe("packages/client/src/features/presets/components/body.tsx", "packages/client/src/features/chat/index.ts", '{"imports":{"#*":"./src/*/index.ts","#src/*":"./src/*"}}');
// A file module: #src/.
probe("packages/server/src/domain/chat/verbs/turn.ts", "packages/server/src/foundation/clock.ts", '{"imports":{"#*":"./src/*/index.ts","#src/*":"./src/*"}}');
// A package with no grouping directory: the top directory is the module.
probe("packages/kit/src/ids/deep/a.ts", "packages/kit/src/time/units.ts", '{"imports":{"#*":"./src/*/index.ts"}}', "packages/kit/src/time/index.ts");
// A package specifier passes through.
probe("packages/client/src/features/chat/a.ts", "@orb/kit/ids", '{"imports":{"#*":"./src/*/index.ts","#src/*":"./src/*"}}');
// Another package's path is refused.
probe("packages/client/src/features/chat/a.ts", "packages/kit/src/ids/index.ts", '{"imports":{"#*":"./src/*/index.ts","#src/*":"./src/*"}}');
// A package with no #src/ alias: a same-module target two climbs up, or a file module, has no allowed form.
probe("packages/kit/src/ids/deep/er/a.ts", "packages/kit/src/ids/brand.ts", '{"imports":{"#*":"./src/*/index.ts"}}');
probe("packages/kit/src/ids/a.ts", "packages/kit/src/time.ts", '{"imports":{"#*":"./src/*/index.ts"}}');
