# Findings — Settings Schema Unification

## Current state (two parallel registries)

**Core registry** — `src/core/settings/lib/schema.ts`:
- `coreSections: SettingsSection[]` + `corePages: SettingsPage[]`
- `registerSettingsSection(section)` / `registerSettingsPage(page)` — idempotent (Object.assign on HMR re-register), sorts by `order`
- `getSettingsSections()` — merges `coreSections` + `getPluginSections()` from HookRegistry, dedups by id (last wins), sorts by `order`
- `getSettingsPages(sectionId)` — merges `corePages` + `getPluginPages(sectionId)`, dedups by sectionId/pageId
- `getSettingsSectionGroups()` — groups into `general` / `modules`
- `getSettingsSection(sectionId)` / `getSettingsPage(sectionId, pageId)` — core first, then plugin

**Plugin registry** — `src/core/plugins/HookRegistry.ts`:
- `pluginSections: SettingsSection[]` + `pluginPages: SettingsPage[]` + `pluginSettingsLinks: SettingsLink[]` + `pluginWidgets` + `pluginNavItems` + `pluginDndCollections`
- `registerPluginSettingsSection(section, pluginName)` / `registerPluginSettingsPage(page, pluginName)` — same idempotent + sort pattern
- `getAllSettingsSections()` / `getAllSettingsPages(sectionId)` — plugin-only
- Tracks `pluginRegistrations` Map for debugging/unloading (which plugin registered what)

**Consumers** (35+ import sites across `module-*`, `plugins-elvanto-sync`, `src/core/`):
- `src/core/settings/dashboard.tsx` — `getSettingsPage`, `getSettingsSection`, `getSettingsSectionGroups`
- `src/modules/people/settings.ts` — `registerSettingsSection`
- `src/content/plugins/elvanto-sync/index.ts` — `registerElvantoSyncPages`, `registerElvantoSyncSettingsLinks`, `registerElvantoSyncWidgets`
- `src/core/settings/settings.ts` — registers core sections (general, appearance, email, integrations)

**Tests**: None exist for `schema.ts` or HookRegistry settings registration. Only `PluginLoader.test.tsx` and `dragndrop-api.test.tsx` in `src/core/plugins/__tests__/`.

## Constraints from decision.md files

**core/settings/decision.md** (§6): Core exports `registerSettingsSection(section)` + `registerSettingsPage(page)` API — settings-schema extension point (core #41). Section registry = typed array; page registry = map by section ID → single source of truth.

**core/settings/decision.md** (§12.6): Card list grouped via `SettingsSection.group` + `getSettingsSectionGroups()`. Core registrations declare `group: 'general'`, module/plugin sections default to `modules`.

**plugin-architecture/decision.md** (§1.1.c): Hooks (`settingsSections`, `settingsPages`, …) → UI extensible **without core changes**. Plugin-facing contract must stay stable.

**plugin-architecture/decision.md** (§1.1.a): Dev `/src/content/plugins/` → prod `/public/content/plugins/` (both gitignored) → survives repo updates.

**module-design/decision.md** (§10): Settings sections/pages are CONTENT-ONLY; settings split shell owns Page.Main/Header/Body.

## Gap analysis

| Issue | Current | Desired |
|---|---|---|
| Two registries | `coreSections`/`corePages` in schema.ts + `pluginSections`/`pluginPages` in HookRegistry | Single adapter in registry.ts |
| Merge/dedup logic | Manual spread + Set dedup in `getSettingsSections()` | Single array, dedup by id |
| Source tracking | HookRegistry tracks pluginRegistrations; schema.ts has no source | Unified source field ('core' \| 'module' \| pluginName) |
| SettingsLink | Only in HookRegistry (`pluginSettingsLinks`) | Move to unified registry |
| Tests | None for settings registration | New unit tests for registry |

## Decision points (assessed against decision.md)

1. **schema.ts → re-export shim** — Keep `schema.ts` as `export * from './registry'` to avoid touching 35+ import sites. Plugin hook contract unchanged.
2. **SettingsLink → unified registry** — It's settings-related; belongs with sections/pages.
3. **Source tracking → preserve** — Needed for plugin enable/disable (WP-style unloading).
4. **No ADR conflicts** — settings-schema extension point (core #41) is designed for module/plugin registration; unification strengthens it.
