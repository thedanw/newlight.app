# Decisions

Architectural commitments made in this project.

## Settings Schema Unification (2026-12-28)

Unify the two parallel settings registries (core `schema.ts` + plugin `HookRegistry.ts`) into a single adapter (`src/core/settings/lib/registry.ts`).

- `schema.ts` becomes a re-export shim (`export * from './registry'`) to preserve all import sites.
- `HookRegistry.ts` delegates settings registration to the registry; removes parallel `pluginSections`/`pluginPages` arrays.
- `SettingsLink` registration/lookup moves to the unified registry.
- Source tracking ('core' \| 'module' \| pluginName) preserved for plugin enable/disable.
- No behavior change — pure refactor. No ADR conflicts.

