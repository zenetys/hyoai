"use client";

import {
    createContext,
    type RefObject,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
} from "react";

import {
    type DropAction,
    type DropTarget,
    type DropZone,
    edgeSpeed,
    pastThreshold,
    readDropTarget,
    resolveDrop,
    sameTarget,
    targetAt,
} from "@/lib/conversations/drop";
import type { ConversationMeta } from "@/types/chat";

/**
 * A conversation being dragged, with the place it would land on if dropped now. The target is
 * null when the pointer is over nothing, or over a place where the drop would do nothing.
 */
export interface ConversationDrag {
    meta: ConversationMeta;
    target: DropTarget | null;
    action: DropAction | null;
}

/**
 * What the rows of the list need: start a drag from a press, know which row is dragged, and
 * which one just landed.
 */
export interface ConversationDragApi {
    begin: (meta: ConversationMeta, event: React.PointerEvent) => void;
    draggingId: string | null;
    landedId: string | null;
}

// Set by the grouped list only: a row rendered anywhere else (search results, embed) never drags.
export const ConversationDragContext = createContext<ConversationDragApi | null>(null);

/**
 * Drag helpers of the list a row belongs to, or null outside the grouped list.
 */
export function useConversationDragContext(): ConversationDragApi | null {
    return useContext(ConversationDragContext);
}

/**
 * A press on a row, until it is released: a click below the threshold, a drag beyond it.
 */
interface Session {
    meta: ConversationMeta;
    pointerId: number;
    start: { x: number; y: number };
    point: { x: number; y: number };
    started: boolean;
    target: DropTarget | null;
    action: DropAction | null;
    frame: number | null;
    scrollTop: number;
    detach: () => void;
}

// End of a press: released, still held (Escape, list gone) or lost (pointer cancelled, page left).
type End = "release" | "held" | "lost";

// Gap from the pointer to the top left corner of the ghost, so the ghost never hides the target.
const GHOST_OFFSET = { x: 16, y: 14 };

/**
 * Put the ghost next to the pointer.
 *
 * @param ghost - The ghost element
 * @param point - The pointer
 */
function place(ghost: HTMLElement, point: { x: number; y: number }): void {
    const x = point.x + GHOST_OFFSET.x;
    const y = point.y + GHOST_OFFSET.y;
    ghost.style.transform = `translate(${x}px, ${y}px)`;
}

/**
 * Swallow the click the browser sends after the button of a drag is released, so the row the
 * drag started from does not open, nor the element it ended on react. The listener is gone by
 * the next task when no click comes, for instance after a release outside the window.
 */
function swallowNextClick(): void {
    const swallow = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
}

/**
 * Swallow the click of the coming release of a pointer, for a drag that ended while its button
 * was still down. A new press means the release happened out of reach, and nothing is swallowed.
 *
 * @param pointerId - Pointer whose release ends the gesture
 */
function swallowClickOfRelease(pointerId: number): void {
    const stop = () => {
        window.removeEventListener("pointerup", release, true);
        window.removeEventListener("pointerdown", stop, true);
    };
    const release = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) return;
        stop();
        swallowNextClick();
    };
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointerdown", stop, true);
}

/**
 * Drag a conversation of the sidebar onto a project with the mouse. A press on the title of a
 * row stays a click until the pointer travels 5 pixels; the drag then follows the pointer through
 * window listeners, so it survives the list re-rendering under it. The targets are the elements
 * of the list marked data-drop, measured on every move: the one under the pointer, within the
 * visible part of the list, is lit when dropping there would do something. The list scrolls
 * when the pointer nears its top or bottom edge, and the target follows any scroll of the list.
 *
 * Only the mouse drags, with the main button and no modifier: touch and pen keep their scroll
 * and long press. Escape, leaving the window, hiding the tab, pointer cancellation, a release
 * the page never saw or the list being disabled (sidebar folded, narrow window) cancel the drag
 * without any change, and the click of the release opens nothing.
 *
 * @param rootRef - Root of the list, holding the drop targets
 * @param enabled - Whether a drag may start, and whether one in progress may go on
 * @param projectIds - Ids of the existing projects
 * @param onDrop - Called with the conversation and the action when it is dropped on a target
 * @returns The drag in progress, a ref for the ghost element, and the helpers for the rows
 */
export function useConversationDrag({
    rootRef,
    enabled,
    projectIds,
    onDrop,
}: {
    rootRef: RefObject<HTMLElement | null>;
    enabled: boolean;
    projectIds: readonly string[];
    onDrop: (meta: ConversationMeta, action: DropAction) => void;
}): {
    drag: ConversationDrag | null;
    ghostRef: (node: HTMLElement | null) => void;
    begin: (meta: ConversationMeta, event: React.PointerEvent) => void;
    cancel: () => void;
} {
    const [drag, setDrag] = useState<ConversationDrag | null>(null);
    const sessionRef = useRef<Session | null>(null);
    const ghost = useRef<HTMLElement | null>(null);
    const enabledRef = useRef(enabled);
    const projectIdsRef = useRef(projectIds);
    const onDropRef = useRef(onDrop);
    useEffect(() => {
        enabledRef.current = enabled;
        projectIdsRef.current = projectIds;
        onDropRef.current = onDrop;
    }, [enabled, projectIds, onDrop]);

    const ghostRef = useCallback((node: HTMLElement | null) => {
        ghost.current = node;
        const session = sessionRef.current;
        if (node && session) place(node, session.point);
    }, []);

    /**
     * Scrollable box of the list, whose rectangle is the visible part of the list.
     */
    const viewport = useCallback((): HTMLElement | null => {
        const root = rootRef.current;
        if (!root) return null;
        return root.closest<HTMLElement>('[data-slot="scroll-area-viewport"]') ?? root;
    }, [rootRef]);

    /**
     * Find the target under the pointer, and tell the list when it changed.
     */
    const aim = useCallback(
        (session: Session) => {
            const root = rootRef.current;
            const box = viewport();
            if (!root || !box) return;
            const zones: DropZone[] = [];
            for (const node of root.querySelectorAll<HTMLElement>("[data-drop]")) {
                const target = readDropTarget(node.dataset.drop, node.dataset.dropProject);
                if (target) zones.push({ target, box: node.getBoundingClientRect() });
            }
            const under = targetAt(
                zones,
                session.point.x,
                session.point.y,
                box.getBoundingClientRect(),
            );
            const action = resolveDrop(session.meta, under, projectIdsRef.current);
            const target = action ? under : null;
            if (sameTarget(target, session.target)) return;
            session.target = target;
            session.action = action;
            setDrag({ meta: session.meta, target, action });
        },
        [rootRef, viewport],
    );

    /**
     * Scroll the list while the pointer stays near one of its edges, over the sidebar. Whatever
     * scrolled it, the edges or the wheel, the targets moved under the pointer, so it aims again.
     * Runs once a frame until the drag ends.
     */
    const autoScroll = useCallback(
        (session: Session) => {
            session.scrollTop = viewport()?.scrollTop ?? 0;
            const tick = () => {
                const box = viewport();
                if (box) {
                    const rect = box.getBoundingClientRect();
                    const over = session.point.x >= rect.left && session.point.x < rect.right;
                    const speed = over ? edgeSpeed(session.point.y, rect.top, rect.bottom) : 0;
                    if (speed !== 0) box.scrollTop += speed;
                    if (box.scrollTop !== session.scrollTop) {
                        session.scrollTop = box.scrollTop;
                        aim(session);
                    }
                }
                session.frame = window.requestAnimationFrame(tick);
            };
            session.frame = window.requestAnimationFrame(tick);
        },
        [aim, viewport],
    );

    /**
     * End a press: a release on a target drops, any other end changes nothing. The click of the
     * release of a drag is swallowed, now or when the button still down comes up.
     */
    const finish = useCallback((session: Session, end: End) => {
        session.detach();
        if (session.frame !== null) window.cancelAnimationFrame(session.frame);
        if (sessionRef.current === session) sessionRef.current = null;
        if (!session.started) return;
        document.documentElement.removeAttribute("data-dragging");
        if (end === "release") swallowNextClick();
        else if (end === "held") swallowClickOfRelease(session.pointerId);
        setDrag(null);
        if (end === "release" && session.action) onDropRef.current(session.meta, session.action);
    }, []);

    /**
     * Turn a press into a drag once the pointer went past the threshold.
     */
    const lift = useCallback(
        (session: Session) => {
            session.started = true;
            document.documentElement.setAttribute("data-dragging", "");
            window.getSelection()?.removeAllRanges();

            // The press focused the title: a hover card waiting to open on that focus is dropped
            const active = document.activeElement;
            if (active instanceof HTMLElement && rootRef.current?.contains(active)) active.blur();
            setDrag({ meta: session.meta, target: null, action: null });
            aim(session);
            autoScroll(session);
        },
        [aim, autoScroll, rootRef],
    );

    const begin = useCallback(
        (meta: ConversationMeta, event: React.PointerEvent) => {
            if (!enabledRef.current || sessionRef.current) return;
            if (event.pointerType !== "mouse" || event.button !== 0) return;
            if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            const start = { x: event.clientX, y: event.clientY };
            const session: Session = {
                meta,
                pointerId: event.pointerId,
                start,
                point: start,
                started: false,
                target: null,
                action: null,
                frame: null,
                scrollTop: 0,
                detach: () => {},
            };

            const move = (moved: PointerEvent) => {
                if (moved.pointerId !== session.pointerId) return;

                // The release went somewhere the page could not see, such as a context menu
                if ((moved.buttons & 1) === 0) {
                    finish(session, "lost");
                    return;
                }
                session.point = { x: moved.clientX, y: moved.clientY };
                if (!session.started) {
                    if (!pastThreshold(session.start, session.point)) return;
                    lift(session);
                }
                if (ghost.current) place(ghost.current, session.point);
                aim(session);
            };
            const up = (released: PointerEvent) => {
                if (released.pointerId !== session.pointerId) return;
                if (session.started) {
                    session.point = { x: released.clientX, y: released.clientY };
                    aim(session);
                }
                finish(session, "release");
            };
            const lost = () => finish(session, "lost");
            const key = (pressed: KeyboardEvent) => {
                if (pressed.key !== "Escape" || !session.started) return;

                // The drag takes the key: it does not also close a dialog or the sidebar sheet
                pressed.preventDefault();
                pressed.stopPropagation();
                finish(session, "held");
            };
            const hidden = () => {
                if (document.visibilityState === "hidden") finish(session, "lost");
            };

            // A native menu opened mid-drag would take the release away from the page
            const menu = (opened: MouseEvent) => {
                if (session.started) opened.preventDefault();
            };

            window.addEventListener("pointermove", move, true);
            window.addEventListener("pointerup", up, true);
            window.addEventListener("pointercancel", lost, true);
            window.addEventListener("keydown", key, true);
            window.addEventListener("contextmenu", menu, true);
            window.addEventListener("blur", lost);
            document.addEventListener("visibilitychange", hidden);
            session.detach = () => {
                window.removeEventListener("pointermove", move, true);
                window.removeEventListener("pointerup", up, true);
                window.removeEventListener("pointercancel", lost, true);
                window.removeEventListener("keydown", key, true);
                window.removeEventListener("contextmenu", menu, true);
                window.removeEventListener("blur", lost);
                document.removeEventListener("visibilitychange", hidden);
            };
            sessionRef.current = session;
        },
        [aim, finish, lift],
    );

    const cancel = useCallback(() => {
        const session = sessionRef.current;
        if (session) finish(session, "held");
    }, [finish]);

    // A sidebar folded or a window turned narrow mid-drag ends it where it is, without a drop
    useEffect(() => {
        if (!enabled) cancel();
    }, [cancel, enabled]);

    // Unmounting the list mid-drag must not leave the page in the dragging state
    useEffect(() => cancel, [cancel]);

    return { drag, ghostRef, begin, cancel };
}
