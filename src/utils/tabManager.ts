import type { DocumentTab } from "../types";

/**
 * Tabs with unsaved edits (dirty) are ALWAYS protected from automatic cleanup.
 */
export function isTabProtected(tab: Pick<DocumentTab, "dirty">): boolean {
  return Boolean(tab.dirty);
}

/**
 * Single-document convergence when opening a note normally (sidebar click,
 * search hit, or desktop calendar jump):
 * keeps only the opened target tab plus any dirty (unsaved) draft tabs,
 * and returns file paths of closed tabs so their watchers can be cleaned up.
 */
export function reconcileTabsForSingleOpen(
  tabs: DocumentTab[],
  targetTab: DocumentTab,
  existed: boolean
): { nextTabs: DocumentTab[]; closedPaths: string[] } {
  const closedPaths: string[] = [];
  const kept: DocumentTab[] = [];

  for (const t of tabs) {
    if (existed && t.id === targetTab.id) {
      kept.push(t);
    } else if (isTabProtected(t)) {
      kept.push(t);
    } else if (t.path) {
      closedPaths.push(t.path);
    }
  }

  if (!existed) {
    kept.push(targetTab);
  }

  return { nextTabs: kept, closedPaths };
}

/**
 * Startup session convergence: restores only the last active tab plus any
 * unsaved dirty drafts so stale accumulated saved tabs are cleared automatically.
 */
export function reconcileTabsOnStartup(
  tabs: DocumentTab[],
  preferredActiveId: string | null
): { nextTabs: DocumentTab[]; activeId: string | null; closedPaths: string[] } {
  if (tabs.length === 0) {
    return { nextTabs: [], activeId: null, closedPaths: [] };
  }
  const activeTab = tabs.find((t) => t.id === preferredActiveId) || tabs[0];
  const closedPaths: string[] = [];
  const nextTabs: DocumentTab[] = [];

  for (const t of tabs) {
    if (t.id === activeTab.id || isTabProtected(t)) {
      nextTabs.push(t);
    } else if (t.path) {
      closedPaths.push(t.path);
    }
  }

  return { nextTabs, activeId: activeTab.id, closedPaths };
}

/**
 * Closes every other clean (saved/non-dirty) tab except `keepTabId`.
 */
export function closeOtherSavedTabs(
  tabs: DocumentTab[],
  keepTabId: string
): { nextTabs: DocumentTab[]; closedPaths: string[] } {
  const closedPaths: string[] = [];
  const nextTabs: DocumentTab[] = [];

  for (const t of tabs) {
    if (t.id === keepTabId || isTabProtected(t)) {
      nextTabs.push(t);
    } else if (t.path) {
      closedPaths.push(t.path);
    }
  }

  return { nextTabs, closedPaths };
}

/**
 * Closes all clean tabs (leaving dirty drafts intact, or creating one fresh
 * blank tab if every tab was clean).
 */
export function closeAllSavedTabs(
  tabs: DocumentTab[],
  createFallbackTab: () => DocumentTab
): { nextTabs: DocumentTab[]; activeId: string; closedPaths: string[] } {
  const closedPaths: string[] = [];
  const protectedTabs: DocumentTab[] = [];

  for (const t of tabs) {
    if (isTabProtected(t)) {
      protectedTabs.push(t);
    } else if (t.path) {
      closedPaths.push(t.path);
    }
  }

  if (protectedTabs.length === 0) {
    const fresh = createFallbackTab();
    return { nextTabs: [fresh], activeId: fresh.id, closedPaths };
  }

  return {
    nextTabs: protectedTabs,
    activeId: protectedTabs[protectedTabs.length - 1].id,
    closedPaths,
  };
}
