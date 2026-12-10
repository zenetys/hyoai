/**
 * A sidebar element to focus: a conversation row, else the header of a project.
 *
 * @param conversationId - Conversation whose row should take the focus
 * @param projectId - Project whose header takes the focus when the row is not drawn
 */
export interface SidebarTarget {
    conversationId?: string;
    projectId?: string;
}

/**
 * Find an element in the copy of the sidebar the reader sees. The sidebar is
 * mounted twice, in the desktop column and in the phone drawer: the column is
 * not drawn on a phone and turns inert once folded.
 *
 * @param selector - CSS selector of the element
 * @returns The first match that is drawn and not inert, or null
 */
function visibleMatch(selector: string): HTMLElement | null {
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
        if (element.getClientRects().length > 0 && !element.closest("[inert]")) return element;
    }
    return null;
}

/**
 * Focus a conversation row in the copy of the sidebar the reader sees. When the
 * row is not drawn, because its section is folded or shows only a preview, the
 * header of the project takes the focus instead.
 *
 * @param target - Row and project header to look for
 * @returns True when an element took the focus
 */
export function focusSidebarItem(target: SidebarTarget): boolean {
    const selectors: string[] = [];
    if (target.conversationId) {
        selectors.push(`[data-conversation-id="${CSS.escape(target.conversationId)}"]`);
    }
    if (target.projectId) selectors.push(`[data-project-id="${CSS.escape(target.projectId)}"]`);
    for (const selector of selectors) {
        const element = visibleMatch(selector);
        if (!element) continue;
        element.focus();
        return document.activeElement === element;
    }
    return false;
}

/**
 * Give the focus back to a sidebar row once the sidebar has re-rendered. A row
 * that moves to another section remounts there and takes its menu and dialog
 * with it, so the focus would fall back on the page. Does nothing when the focus
 * already sits on an element.
 *
 * @param target - Row and project header to look for
 */
export function refocusSidebarItem(target: SidebarTarget): void {
    window.setTimeout(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        focusSidebarItem(target);
    }, 100);
}
