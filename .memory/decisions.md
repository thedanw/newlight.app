# Decisions

Architectural commitments made in this project.


- [stage-options-bug-fix] Replace STAGE_OPTIONS[0]?.id with journeyStages[0]?.id in MapJourneysTab.tsx addTransform() — journeyStages is already loaded from Supabase

- [journey-stages-deleted-at-400-fix] Remove .is('deleted_at', null) from journey_stages queries — table has no deleted_at column (only id, slug, label, color, sort_order, is_terminal). Affected MapJourneysTab.tsx and mapping-engine.ts in both src/ and public/ copies.

- [edge-function-dynamic-import-fix] Replace dynamic await import() calls in edge-function.ts entitySyncs with direct calls to statically imported functions (syncPeople, syncHouseholds, syncJourney). Dynamic imports fail at Supabase Edge Function runtime. Applied to both src/ and public/ copies.
