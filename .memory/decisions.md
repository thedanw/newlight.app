# Decisions

Architectural commitments made in this project.

## Settings Schema Unification (2026-12-28)

Unify the two parallel settings registries (core `schema.ts` + plugin `HookRegistry.ts`) into a single adapter (`src/core/settings/lib/registry.ts`).

- `schema.ts` becomes a re-export shim (`export * from './registry'`) to preserve all import sites.
- `HookRegistry.ts` delegates settings registration to the registry; removes parallel `pluginSections`/`pluginPages` arrays.
- `SettingsLink` registration/lookup moves to the unified registry.
- Source tracking ('core' \| 'module' \| pluginName) preserved for plugin enable/disable.
- No behavior change — pure refactor. No ADR conflicts.

## Elvanto Sync Decisions

- [stage-options-bug-fix] Replace STAGE_OPTIONS[0]?.id with journeyStages[0]?.id in MapJourneysTab.tsx addTransform() — journeyStages is already loaded from Supabase

- [journey-stages-deleted-at-400-fix] Remove .is('deleted_at', null) from journey_stages queries — table has no deleted_at column (only id, slug, label, color, sort_order, is_terminal). Affected MapJourneysTab.tsx and mapping-engine.ts in both src/ and public/ copies.

- [edge-function-dynamic-import-fix] Replace dynamic await import() calls in edge-function.ts entitySyncs with direct calls to statically imported functions (syncPeople, syncHouseholds, syncJourney). Dynamic imports fail at Supabase Edge Function runtime. Applied to both src/ and public/ copies.

- [journey-transform-groups-sync-fix] Fixed journey transform groups not being applied during sync. Root causes: (1) category condition matched UUID instead of name, (2) slug→UUID resolution deleted already-UUID stage values, (3) location matching was case-sensitive, (4) journey-sync.ts and people-sync.ts ignored journey_transform_groups config. Fixed in edge function people-sync.ts, shared mapping-engine.ts, browser people-sync.ts, and journey-sync.ts.
