import type { ConversationMeta } from "@/types/chat";

// Place of the sidebar a dragged conversation can be dropped on.
export type DropTarget =
    { kind: "project"; projectId: string } | { kind: "loose" } | { kind: "new" };

// What a drop does: move into a project or out of every project, or ask for a new project.
export type DropAction = { kind: "move"; projectId: string | null } | { kind: "create" };

/**
 * Rectangle in viewport coordinates, as getBoundingClientRect gives it.
 */
export interface Box {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

/**
 * A drop target and the rectangle it covers on screen.
 */
export interface DropZone {
    target: DropTarget;
    box: Box;
}

/**
 * Drop target named by the data-drop attributes of an element.
 *
 * @param kind - Value of data-drop: "project", "loose" or "new"
 * @param projectId - Value of data-drop-project, for a project
 * @returns The target, or null for an unknown kind or a project without id
 */
export function readDropTarget(
    kind: string | undefined,
    projectId: string | undefined,
): DropTarget | null {
    if (kind === "loose") return { kind: "loose" };
    if (kind === "new") return { kind: "new" };
    if (kind === "project" && projectId) return { kind: "project", projectId };
    return null;
}

/**
 * What dropping a conversation on a target does. A conversation pointing at a project that no
 * longer exists counts as loose, like the sidebar shows it. Dropping it where it already is, on
 * a project that is gone, or nowhere does nothing.
 *
 * @param meta - The dragged conversation
 * @param target - Target under the pointer, null when there is none
 * @param projectIds - Ids of the existing projects
 * @returns The action, or null when the drop does nothing
 */
export function resolveDrop(
    meta: Pick<ConversationMeta, "projectId">,
    target: DropTarget | null,
    projectIds: readonly string[],
): DropAction | null {
    if (!target) return null;
    if (target.kind === "new") return { kind: "create" };
    const current = meta.projectId && projectIds.includes(meta.projectId) ? meta.projectId : null;
    if (target.kind === "loose") return current ? { kind: "move", projectId: null } : null;
    if (target.projectId === current || !projectIds.includes(target.projectId)) return null;
    return { kind: "move", projectId: target.projectId };
}

/**
 * Whether two targets are the same place, so a pointer moving inside one target changes nothing.
 *
 * @param a - First target
 * @param b - Second target
 * @returns true when both are null, or of the same kind and project
 */
export function sameTarget(a: DropTarget | null, b: DropTarget | null): boolean {
    if (!a || !b) return a === b;
    if (a.kind !== b.kind) return false;
    return a.kind !== "project" || (b.kind === "project" && a.projectId === b.projectId);
}

/**
 * Whether a point lies in a box, its left and top edges included.
 *
 * @param box - The box
 * @param x - Horizontal coordinate
 * @param y - Vertical coordinate
 */
function inside(box: Box, x: number, y: number): boolean {
    return x >= box.left && x < box.right && y >= box.top && y < box.bottom;
}

/**
 * Target under a point. A point outside the visible part of the list hits nothing, even over a
 * zone scrolled out of view. When zones overlap, the smallest one wins, being the most precise.
 *
 * @param zones - Drop zones with their rectangles
 * @param x - Horizontal coordinate of the pointer
 * @param y - Vertical coordinate of the pointer
 * @param clip - Visible part of the list
 * @returns The target, or null
 */
export function targetAt(
    zones: readonly DropZone[],
    x: number,
    y: number,
    clip: Box,
): DropTarget | null {
    if (!inside(clip, x, y)) return null;
    let best: DropZone | null = null;
    let bestArea = Infinity;
    for (const zone of zones) {
        if (!inside(zone.box, x, y)) continue;
        const area = (zone.box.right - zone.box.left) * (zone.box.bottom - zone.box.top);
        if (area < bestArea) {
            best = zone;
            bestArea = area;
        }
    }
    return best?.target ?? null;
}

/**
 * Whether the pointer went far enough from where it was pressed for a drag to start. Below
 * that distance the press stays a click.
 *
 * @param start - Point where the button was pressed
 * @param point - Current point
 * @param threshold - Distance in CSS pixels
 */
export function pastThreshold(
    start: { x: number; y: number },
    point: { x: number; y: number },
    threshold = 5,
): boolean {
    return Math.hypot(point.x - start.x, point.y - start.y) >= threshold;
}

/**
 * Scroll speed of the list while the pointer is near its top or bottom edge: nothing in the
 * middle, then faster the deeper the pointer goes into the band along an edge, up to the
 * maximum at the edge and beyond it. A list shorter than two bands splits its height between
 * them.
 *
 * @param y - Vertical coordinate of the pointer
 * @param top - Top of the visible part of the list
 * @param bottom - Bottom of the visible part of the list
 * @param band - Height of each band, in CSS pixels
 * @param max - Speed at the edge, in CSS pixels per frame
 * @returns Pixels to scroll this frame: negative upwards, positive downwards, 0 otherwise
 */
export function edgeSpeed(y: number, top: number, bottom: number, band = 40, max = 12): number {
    const size = Math.min(band, (bottom - top) / 2);
    if (size <= 0) return 0;
    if (y < top + size) return -Math.ceil(max * Math.min(1, (top + size - y) / size));
    if (y > bottom - size) return Math.ceil(max * Math.min(1, (y - (bottom - size)) / size));
    return 0;
}
