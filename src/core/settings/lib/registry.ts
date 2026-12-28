import type { ComponentType } from 'react'
import type { LucideIcon } from 'lucide-react'

/**
 * Unified Settings Registry — single adapter for all settings sections, pages,
 * and links regardless of origin (core, module, or plugin).
 *
 * Replaces the parallel registries in `src/core/settings/lib/schema.ts`
 * (coreSections/corePages) and `src/core/plugins/HookRegistry.ts`
 * (pluginSections/pluginPages/pluginSettingsLinks).
 *
 * Source tracking ('core' | 'module' | pluginName) enables plugin enable/disable
 * (WP-style unloading) — when a plugin is disabled, its registrations can be
 * removed by source.
 */

/** Dashboard group a settings section renders under. */
export type SettingsSectionGroup = 'general' | 'modules'

export interface SettingsSection {
  /** Stable id used in the URL: `/settings/<id>` */
  id: string
  title: string
  description?: string
  /** Rendered when the section is selected (no page param). */
  component: ComponentType
  /** Lower sorts first. */
  order?: number
  /**
   * Dashboard group this section is listed under. Core platform settings
   * (church info, email, integrations) declare `'general'`; module- and
   * plugin-registered sections default to `'modules'`.
   */
  group?: SettingsSectionGroup
  /**
   * Icon shown in the iOS-style settings list / side nav.
   * Modules should pass their own manifest icon (e.g. `peopleManifest.icon`)
   * so the settings card matches the module. Sections without an explicit
   * icon fall back to a generic icon in the dashboard.
   */
  icon?: LucideIcon
  /** Registration source: 'core', 'module', or plugin name. */
  source?: string
}

export interface SettingsPage {
  /** Owning section id. */
  sectionId: string
  /** Stable id used in the URL: `/settings/<sectionId>/<id>` */
  id: string
  title: string
  component: ComponentType
  /** Lower sorts first. */
  order?: number
  /** Registration source: 'core', 'module', or plugin name. */
  source?: string
}

/**
 * Settings link — a plugin-provided link rendered inside a settings section
 * (e.g. the Elvanto Sync plugin linking to its settings from the People
 * module settings section).
 */
export interface SettingsLink {
  /** Settings section id where the link should appear (e.g. 'people'). */
  sectionId: string
  /** Target settings section to navigate to. */
  targetSectionId: string
  /** Optional target target page within the target section. */
  targetPageId?: string
  label: string
  description?: string
  /** Lower sorts first. */
  order?: number
  /** Registration source: plugin name. */
  source?: string
}

// Internal storage — single arrays for all origins
const sections: SettingsSection[] = []
const pages: SettingsPage[] = []
const links: SettingsLink[] = []

// Track which source registered what (for debugging/unloading)
const registrations = new Map<string, {
  sections: string[]
  pages: string[]
  links: string[]
}>()

function getReg(source: string) {
  return registrations.get(source) ?? { sections: [], pages: [], links: [] }
}

function setReg(source: string, reg: { sections: string[]; pages: string[]; links: string[] }) {
  registrations.set(source, reg)
}

/**
 * Register a settings section. Idempotent under HMR: re-registering the same
 * id replaces in place (last wins) instead of throwing.
 */
export function registerSection(section: SettingsSection, source: string): void {
  const existing = sections.findIndex((s) => s.id === section.id)
  const entry = { ...section, source }
  if (existing >= 0) {
    sections[existing] = entry
  } else {
    sections.push(entry)
    const reg = getReg(source)
    reg.sections.push(section.id)
    setReg(source, reg)
  }
  sections.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

/**
 * Register a settings page. Idempotent under HMR.
 */
export function registerPage(page: SettingsPage, source: string): void {
  const key = `${page.sectionId}/${page.id}`
  const existing = pages.findIndex((p) => p.sectionId === page.sectionId && p.id === page.id)
  const entry = { ...page, source }
  if (existing >= 0) {
    pages[existing] = entry
  } else {
    pages.push(entry)
    const reg = getReg(source)
    reg.pages.push(key)
    setReg(source, reg)
  }
  pages.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

/**
 * Register a settings link. Idempotent under HMR.
 */
export function registerLink(link: SettingsLink, source: string): void {
  const key = `${link.sectionId}/${link.targetSectionId}/${link.targetPageId ?? ''}`
  const existing = links.findIndex(
    (l) => l.sectionId === link.sectionId && l.targetSectionId === link.targetSectionId && l.targetPageId === link.targetPageId,
  )
  const entry = { ...link, source }
  if (existing >= 0) {
    links[existing] = entry
  } else {
    links.push(entry)
    const reg = getReg(source)
    reg.links.push(key)
    setReg(source, reg)
  }
  links.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

/** Get all settings sections (deduped by id, last wins, sorted by order). */
export function getSections(): SettingsSection[] {
  const seen = new Set<string>()
  return sections
    .filter((s) => {
      if (seen.has(s.id)) return false
      seen.add(s.id)
      return true
    })
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

/** Get all settings pages for a section (deduped by sectionId/pageId, sorted by order). */
export function getPages(sectionId: string): SettingsPage[] {
  const seen = new Set<string>()
  return pages
    .filter((p) => p.sectionId === sectionId)
    .filter((p) => {
      const key = `${p.sectionId}/${p.id}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

/** Get a single section by id (undefined if not found). */
export function getSection(sectionId: string): SettingsSection | undefined {
  return sections.find((s) => s.id === sectionId)
}

/** Get a single page by sectionId + pageId (undefined if not found). */
export function getPage(sectionId: string, pageId: string): SettingsPage | undefined {
  return pages.find((p) => p.sectionId === sectionId && p.id === pageId)
}

/** Get all settings links for a section. */
export function getLinks(sectionId: string): SettingsLink[] {
  return links.filter((l) => l.sectionId === sectionId).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

/** Ordered dashboard groups — General Settings first, then Modules. */
const SECTION_GROUPS: Array<{ group: SettingsSectionGroup; label: string }> = [
  { group: 'general', label: 'General Settings' },
  { group: 'modules', label: 'Modules' },
]

/**
 * Get settings sections grouped for the iOS-style dashboard list.
 * Sections without an explicit `group` land in `'modules'`; empty groups
 * are omitted so a group header never renders without content.
 */
export function getSectionGroups(): Array<{
  group: SettingsSectionGroup
  label: string
  sections: SettingsSection[]
}> {
  const all = getSections()
  return SECTION_GROUPS.map(({ group, label }) => ({
    group,
    label,
    sections: all.filter((s) => (s.group ?? 'modules') === group),
  })).filter((grouped) => grouped.sections.length > 0)
}

/** Get registration info for a source (for debugging/unloading). */
export function getRegistrations(source: string) {
  return registrations.get(source)
}

/** Clear all registrations (for testing/hot reload). */
export function clearRegistry(): void {
  sections.length = 0
  pages.length = 0
  links.length = 0
  registrations.clear()
}

/** Clear registrations for a specific source (plugin unload). */
export function clearSource(source: string): void {
  const reg = registrations.get(source)
  if (!reg) return

  reg.sections.forEach((id) => {
    const idx = sections.findIndex((s) => s.id === id)
    if (idx >= 0) sections.splice(idx, 1)
  })
  reg.pages.forEach((key) => {
    const [sectionId, pageId] = key.split('/')
    const idx = pages.findIndex((p) => p.sectionId === sectionId && p.id === pageId)
    if (idx >= 0) pages.splice(idx, 1)
  })
  reg.links.forEach((key) => {
    const [sectionId, targetSectionId, targetPageId] = key.split('/')
    const idx = links.findIndex(
      (l) => l.sectionId === sectionId && l.targetSectionId === targetSectionId && l.targetPageId === targetPageId,
    )
    if (idx >= 0) links.splice(idx, 1)
  })
  registrations.delete(source)
}
