import type {
  SettingsSection,
  SettingsPage,
  SettingsSectionGroup,
  SettingsLink,
} from './registry'
import {
  registerSection,
  registerPage,
  registerLink,
  getSections,
  getPages,
  getSection,
  getPage,
  getSectionGroups,
  getLinks,
  clearRegistry,
  clearSource,
  getRegistrations,
} from './registry'

/**
 * Settings schema — seed of the core #41 `settings-schema` extension point.
 *
 * This file is now a backward-compatible shim over `./registry` (the unified
 * settings adapter). All registrations flow through the single registry;
 * core registrations use source `'core'`. Import sites across modules and
 * plugins continue to work unchanged.
 */

/** Dashboard group a settings section renders under. */
export type { SettingsSectionGroup }

export type { SettingsSection, SettingsPage, SettingsLink }

/**
 * Register a settings section (core source). Backward-compatible wrapper
 * over `registerSection(section, 'core')`.
 */
export function registerSettingsSection(section: SettingsSection): void {
  registerSection(section, 'core')
}

/**
 * Register a settings page (core source). Backward-compatible wrapper
 * over `registerPage(page, 'core')`.
 */
export function registerSettingsPage(page: SettingsPage): void {
  registerPage(page, 'core')
}

/**
 * Register a settings link (core source). Backward-compatible wrapper
 * over `registerLink(link, 'core')`.
 */
export function registerSettingsLink(link: SettingsLink): void {
  registerLink(link, 'core')
}

/** Get all settings sections (deduped by id, last wins, sorted by order). */
export const getSettingsSections = getSections

/** Get all settings pages for a section (deduped, sorted by order). */
export const getSettingsPages = getPages

/** Get settings sections grouped for the iOS-style dashboard list. */
export const getSettingsSectionGroups = getSectionGroups

/** Get a single section by id (undefined if not found). */
export const getSettingsSection = getSection

/** Get a single page by sectionId + pageId (undefined if not found). */
export const getSettingsPage = getPage

/** Get all settings links for a section. */
export const getSettingsLinks = getLinks

/** Clear all registrations (for testing/hot reload). */
export { clearRegistry }

/** Clear registrations for a specific source (plugin unload). */
export { clearSource }

/** Get registration info for a source (for debugging/unloading). */
export { getRegistrations }
