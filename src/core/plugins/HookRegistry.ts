import type { ComponentType } from 'react'
import type { SettingsSection, SettingsPage, SettingsLink } from '@/core/settings/lib/registry'
import type { DndCollection } from '@/core/dragndrop/types'
import {
  registerSection as regRegisterSection,
  registerPage as regRegisterPage,
  registerLink as regRegisterLink,
  getSections as regGetSections,
  getPages as regGetPages,
  getLinks as regGetLinks,
  clearSource as regClearSource,
} from '@/core/settings/lib/registry'

/**
 * Hook Registry — Central registry for plugin-registered extensions
 * Plugins register via hooks declared in their manifest
 *
 * Settings sections/pages/links are delegated to the unified settings
 * registry (`src/core/settings/lib/registry.ts`). Widgets, nav items, and
 * DnD collections remain here.
 */

// Dashboard widget type
export interface DashboardWidget {
  id: string
  title: string
  component: ComponentType
  size?: 'small' | 'medium' | 'large'
}

// Navigation item type
export interface NavItem {
  id: string
  label: string
  route: string
  icon?: string
  order?: number
}

// SettingsLink is re-exported from the unified registry for backward compat
export type { SettingsLink }

// Internal storage — settings sections/pages/links now live in the unified registry
const pluginWidgets: DashboardWidget[] = []
const pluginNavItems: NavItem[] = []
const pluginDndCollections: DndCollection[] = []

// Track which plugin registered what (for debugging/unloading)
const pluginRegistrations = new Map<string, {
  sections: string[]
  pages: string[]
  widgets: string[]
  navItems: string[]
  settingsLinks: string[]
  dndCollections: string[]
}>()

function getReg(pluginName: string) {
  return pluginRegistrations.get(pluginName) ?? { sections: [], pages: [], widgets: [], navItems: [], settingsLinks: [], dndCollections: [] }
}

function setReg(pluginName: string, reg: { sections: string[]; pages: string[]; widgets: string[]; navItems: string[]; settingsLinks: string[]; dndCollections: string[] }) {
  pluginRegistrations.set(pluginName, reg)
}

/**
 * Register a settings section from a plugin.
 * Delegates to the unified registry with source = pluginName.
 */
export function registerPluginSettingsSection(section: SettingsSection, pluginName: string): void {
  regRegisterSection(section, pluginName)
  const reg = getReg(pluginName)
  if (!reg.sections.includes(section.id)) {
    reg.sections.push(section.id)
    setReg(pluginName, reg)
  }
}

/**
 * Register a settings page from a plugin.
 * Delegates to the unified registry with source = pluginName.
 */
export function registerPluginSettingsPage(page: SettingsPage, pluginName: string): void {
  regRegisterPage(page, pluginName)
  const key = `${page.sectionId}/${page.id}`
  const reg = getReg(pluginName)
  if (!reg.pages.includes(key)) {
    reg.pages.push(key)
    setReg(pluginName, reg)
  }
}

/**
 * Register a dashboard widget from a plugin
 */
export function registerPluginDashboardWidget(widget: DashboardWidget, pluginName: string): void {
  const idx = pluginWidgets.findIndex((w) => w.id === widget.id)
  if (idx >= 0) {
    pluginWidgets[idx] = widget
  } else {
    pluginWidgets.push(widget)
    const reg = getReg(pluginName)
    reg.widgets.push(widget.id)
    setReg(pluginName, reg)
  }
}

/**
 * Register a navigation item from a plugin
 */
export function registerPluginNavItem(item: NavItem, pluginName: string): void {
  const idx = pluginNavItems.findIndex((n) => n.id === item.id)
  if (idx >= 0) {
    pluginNavItems[idx] = item
  } else {
    pluginNavItems.push(item)
    const reg = getReg(pluginName)
    reg.navItems.push(item.id)
    setReg(pluginName, reg)
  }
  pluginNavItems.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

/**
 * Register a settings link from a plugin (rendered inside a settings section).
 * Delegates to the unified registry with source = pluginName.
 */
export function registerPluginSettingsLink(link: SettingsLink, pluginName: string): void {
  regRegisterLink(link, pluginName)
  const key = `${link.sectionId}/${link.targetSectionId}/${link.targetPageId ?? ''}`
  const reg = getReg(pluginName)
  if (!reg.settingsLinks.includes(key)) {
    reg.settingsLinks.push(key)
    setReg(pluginName, reg)
  }
}

/**
 * Register a drag-and-drop collection from a plugin
 */
export function registerDndCollection(collection: DndCollection, pluginName: string): void {
  const idx = pluginDndCollections.findIndex((c) => c.id === collection.id)
  if (idx >= 0) {
    pluginDndCollections[idx] = collection
  } else {
    pluginDndCollections.push(collection)
    const reg = getReg(pluginName)
    reg.dndCollections.push(collection.id)
    setReg(pluginName, reg)
  }
}

/**
 * Get all registered drag-and-drop collections
 */
export function getDndCollections(): DndCollection[] {
  return pluginDndCollections
}

/**
 * Get all registered settings links for a settings section.
 * Delegates to the unified registry.
 */
export function getSettingsLinks(sectionId: string): SettingsLink[] {
  return regGetLinks(sectionId)
}

/**
 * Get all settings pages registered by a specific plugin
 * (used by the Plugins section to link to a plugin's settings)
 */
export function getPluginSettingsPages(pluginName: string): SettingsPage[] {
  const reg = pluginRegistrations.get(pluginName)
  if (!reg) return []
  return reg.pages
    .map((key) => {
      const [sectionId, pageId] = key.split('/')
      return regGetPages(sectionId).find((p) => p.id === pageId)
    })
    .filter((p): p is SettingsPage => Boolean(p))
}

/**
 * Get all registered settings sections (core + plugins).
 * Delegates to the unified registry.
 */
export function getAllSettingsSections(): SettingsSection[] {
  return regGetSections()
}

/**
 * Get all registered settings pages for a section (core + plugins).
 * Delegates to the unified registry.
 */
export function getAllSettingsPages(sectionId: string): SettingsPage[] {
  return regGetPages(sectionId)
}

/**
 * Get all registered dashboard widgets
 */
export function getAllDashboardWidgets(): DashboardWidget[] {
  return pluginWidgets
}

/**
 * Get all registered navigation items
 */
export function getAllNavItems(): NavItem[] {
  return pluginNavItems
}

/**
 * Get registration info for a plugin (for debugging)
 */
export function getPluginRegistrations(pluginName: string) {
  return pluginRegistrations.get(pluginName)
}

/**
 * Clear all plugin registrations (for testing/hot reload).
 * Also clears the source's entries in the unified registry.
 */
export function clearPluginRegistrations(pluginName?: string): void {
  if (pluginName) {
    regClearSource(pluginName)
    const reg = pluginRegistrations.get(pluginName)
    if (reg) {
      // Remove DnD collections for this plugin (not in unified registry)
      reg.dndCollections.forEach((id) => {
        const idx = pluginDndCollections.findIndex((c) => c.id === id)
        if (idx >= 0) pluginDndCollections.splice(idx, 1)
      })
      pluginRegistrations.delete(pluginName)
    }
  } else {
    // Clear all sources in the unified registry
    for (const pluginName of pluginRegistrations.keys()) {
      regClearSource(pluginName)
    }
    pluginWidgets.length = 0
    pluginNavItems.length = 0
    pluginDndCollections.length = 0
    pluginRegistrations.clear()
  }
}

/**
 * Hook registration functions that plugins call
 * These are the "hook implementations" declared in manifest.json
 */
export const pluginHooks = {
  settingsSections: (pluginName: string) => {
    // Plugin calls this with its register function
    // We wrap to track plugin name
    return (section: SettingsSection) => registerPluginSettingsSection(section, pluginName)
  },
  
  settingsPages: (pluginName: string) => {
    return (page: SettingsPage) => registerPluginSettingsPage(page, pluginName)
  },
  
  dashboardWidgets: (pluginName: string) => {
    return (widget: DashboardWidget) => registerPluginDashboardWidget(widget, pluginName)
  },
  
  navItems: (pluginName: string) => {
    return (item: NavItem) => registerPluginNavItem(item, pluginName)
  },

  settingsLinks: (pluginName: string) => {
    return (link: SettingsLink) => registerPluginSettingsLink(link, pluginName)
  },
}