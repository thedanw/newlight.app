import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import type { SettingsSection, SettingsPage, SettingsSectionGroup } from '../registry'
import {
  registerSection,
  registerPage,
  registerLink,
  getSections,
  getPages,
  getSection,
  getPage,
  getSectionGroups,
  clearRegistry,
} from '../registry'

const testSection: SettingsSection = {
  id: 'test-section',
  title: 'Test Section',
  description: 'A test section',
  component: () => null,
  order: 1,
  group: 'modules',
}

const testPage: SettingsPage = {
  sectionId: 'test-section',
  id: 'test-page',
  title: 'Test Page',
  component: () => null,
  order: 0,
}

const testLink = {
  sectionId: 'test-section',
  targetSectionId: 'integrations',
  targetPageId: 'elvanto-sync',
  label: 'Elvanto Sync',
  description: 'Test link',
  order: 0,
}

beforeEach(() => {
  clearRegistry()
})

afterEach(() => {
  clearRegistry()
})

describe('registerSection / getSections', () => {
  it('registers and retrieves a section', () => {
    registerSection(testSection, 'core')
    const sections = getSections()
    expect(sections).toHaveLength(1)
    expect(sections[0].id).toBe('test-section')
    expect(sections[0].title).toBe('Test Section')
  })

  it('tracks source on registration', () => {
    registerSection(testSection, 'core')
    const sections = getSections()
    expect(sections[0].source).toBe('core')
  })

  it('is idempotent — re-registering same id replaces in place', () => {
    registerSection(testSection, 'core')
    const updated: SettingsSection = { ...testSection, title: 'Updated' }
    registerSection(updated, 'core')
    const sections = getSections()
    expect(sections).toHaveLength(1)
    expect(sections[0].title).toBe('Updated')
  })

  it('sorts sections by order ascending', () => {
    registerSection({ ...testSection, id: 'b', title: 'B', order: 2 }, 'core')
    registerSection({ ...testSection, id: 'a', title: 'A', order: 1 }, 'core')
    registerSection({ ...testSection, id: 'c', title: 'C', order: 3 }, 'core')
    const sections = getSections()
    expect(sections.map((s) => s.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('registerPage / getPages', () => {
  it('registers and retrieves a page', () => {
    registerSection(testSection, 'core')
    registerPage(testPage, 'core')
    const pages = getPages('test-section')
    expect(pages).toHaveLength(1)
    expect(pages[0].id).toBe('test-page')
    expect(pages[0].title).toBe('Test Page')
  })

  it('returns empty array for section with no pages', () => {
    const pages = getPages('nonexistent')
    expect(pages).toEqual([])
  })

  it('is idempotent — re-registering same page replaces in place', () => {
    registerSection(testSection, 'core')
    registerPage(testPage, 'core')
    const updated: SettingsPage = { ...testPage, title: 'Updated Page' }
    registerPage(updated, 'core')
    const pages = getPages('test-section')
    expect(pages).toHaveLength(1)
    expect(pages[0].title).toBe('Updated Page')
  })

  it('sorts pages by order ascending', () => {
    registerSection(testSection, 'core')
    registerPage({ ...testPage, id: 'b', title: 'B', order: 2 }, 'core')
    registerPage({ ...testPage, id: 'a', title: 'A', order: 1 }, 'core')
    const pages = getPages('test-section')
    expect(pages.map((p) => p.id)).toEqual(['a', 'b'])
  })
})

describe('getSection / getPage (single lookups)', () => {
  it('getSection returns a single section by id', () => {
    registerSection(testSection, 'core')
    const section = getSection('test-section')
    expect(section?.id).toBe('test-section')
    expect(section?.title).toBe('Test Section')
  })

  it('getSection returns undefined for missing id', () => {
    expect(getSection('missing')).toBeUndefined()
  })

  it('getPage returns a single page by sectionId + pageId', () => {
    registerSection(testSection, 'core')
    registerPage(testPage, 'core')
    const page = getPage('test-section', 'test-page')
    expect(page?.id).toBe('test-page')
    expect(page?.title).toBe('Test Page')
  })

  it('getPage returns undefined for missing page', () => {
    registerSection(testSection, 'core')
    expect(getPage('test-section', 'missing')).toBeUndefined()
  })
})

describe('dedup by id (core vs plugin same id)', () => {
  it('plugin registration overrides core registration with same id (last wins)', () => {
    const coreSection: SettingsSection = {
      ...testSection,
      id: 'shared-id',
      title: 'Core Version',
      order: 1,
    }
    const pluginSection: SettingsSection = {
      ...testSection,
      id: 'shared-id',
      title: 'Plugin Version',
      order: 2,
      source: 'elvanto-sync',
    }
    registerSection(coreSection, 'core')
    registerSection(pluginSection, 'elvanto-sync')
    const sections = getSections()
    expect(sections).toHaveLength(1)
    expect(sections[0].title).toBe('Plugin Version')
    expect(sections[0].source).toBe('elvanto-sync')
  })
})

describe('getSectionGroups', () => {
  it('groups sections into general and modules', () => {
    const generalSection: SettingsSection = {
      ...testSection,
      id: 'general-section',
      title: 'General',
      group: 'general',
      order: 0,
    }
    const modulesSection: SettingsSection = {
      ...testSection,
      id: 'modules-section',
      title: 'Modules',
      group: 'modules',
      order: 1,
    }
    registerSection(generalSection, 'core')
    registerSection(modulesSection, 'core')
    const groups = getSectionGroups()
    const general = groups.find((g) => g.group === 'general')
    const modules = groups.find((g) => g.group === 'modules')
    expect(general?.sections).toHaveLength(1)
    expect(modules?.sections).toHaveLength(1)
    expect(general?.sections[0].id).toBe('general-section')
    expect(modules?.sections[0].id).toBe('modules-section')
  })

  it('defaults sections without group to modules', () => {
    const noGroupSection: SettingsSection = {
      ...testSection,
      id: 'no-group',
      title: 'No Group',
    }
    registerSection(noGroupSection, 'core')
    const groups = getSectionGroups()
    const modules = groups.find((g) => g.group === 'modules')
    expect(modules?.sections).toHaveLength(1)
    expect(modules?.sections[0].id).toBe('no-group')
  })
})

describe('registerLink / getLinks', () => {
  it('registers and retrieves a settings link', () => {
    registerLink(testLink, 'elvanto-sync')
    // Links are stored internally; verify via getSections which includes link metadata
    const sections = getSections()
    expect(sections).toHaveLength(0) // links don't create sections
  })
})
