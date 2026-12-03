"use client";

import { ArrowDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ChapterGroup } from "@/components/chat/message/ChapterGroup";
import { MessageRow } from "@/components/chat/message/MessageRow";
import { ToolFlow } from "@/components/chat/message/ToolFlow";
import { Button } from "@/components/ui/button";
import { useActivePathIds, useMessageNode } from "@/hooks/chat/useActiveChat";
import { useStore } from "@/hooks/useStore";
import { useChatInstance } from "@/lib/chat/context";
import { isToolCallNode } from "@/lib/tools/flow";
import { cn } from "@/lib/utils";
import type { MessageNode } from "@/types/chat";

// Chapters per collapsible bundle; a run with more chapters than this is grouped.
const CHAPTER_GROUP_SIZE = 10;

interface RowSegment {
    kind: "row";
    id: string;
}
interface GroupSegment {
    kind: "group";
    ids: string[];
    start: number;
    end: number;
}
interface FlowSegment {
    kind: "flow";
    ids: string[];
}
type ListSegment = RowSegment | GroupSegment | FlowSegment;

/**
 * Build a group segment labeled by the 1-based chapter span its nodes cover.
 *
 * @param ids - Chapter node ids in this bucket
 * @param nodes - Node map, for each id's chapter metadata
 * @returns A group segment with the start and end chapter numbers
 */
function makeGroup(ids: string[], nodes: Record<string, MessageNode>): GroupSegment {
    const indices = ids.map((id) => nodes[id]?.chunk?.index ?? 0);
    return { kind: "group", ids, start: Math.min(...indices) + 1, end: Math.max(...indices) + 1 };
}

/**
 * Turn the flat active path into render segments, bundling runs of consecutive
 * chapter rows into buckets of CHAPTER_GROUP_SIZE chapters so a long map-reduce
 * shows a few headers instead of dozens of rows. Runs no longer than one bucket,
 * and every non-chapter node, stay as plain rows. A tool flow, from the message
 * that called tools to the answer that closes it, is one segment; a result with
 * no call before it is dropped.
 *
 * @param ids - Active path node ids
 * @param nodes - Node map, for each id's chapter metadata
 * @returns Render segments in path order
 */
function planSegments(ids: string[], nodes: Record<string, MessageNode>): ListSegment[] {
    const segments: ListSegment[] = [];
    let i = 0;
    while (i < ids.length) {
        const first = nodes[ids[i]];
        if (isToolCallNode(first)) {
            const flow = [ids[i]];
            i += 1;
            while (i < ids.length) {
                const node = nodes[ids[i]];
                const previous = nodes[ids[i - 1]];
                const continues =
                    node?.role === "tool" ||
                    (node?.role === "assistant" && previous?.role === "tool");
                if (!continues) break;
                flow.push(ids[i]);
                i += 1;
                if (node.role === "assistant" && !isToolCallNode(node)) break;
            }
            segments.push({ kind: "flow", ids: flow });
            continue;
        }
        if (first?.role === "tool") {
            i += 1;
            continue;
        }
        const chunk = first?.chunk;
        if (chunk?.kind !== "chunk") {
            segments.push({ kind: "row", id: ids[i] });
            i += 1;
            continue;
        }
        const run: string[] = [];
        const total = chunk.total;
        while (i < ids.length && nodes[ids[i]]?.chunk?.kind === "chunk") {
            run.push(ids[i]);
            i += 1;
        }
        if (total <= CHAPTER_GROUP_SIZE) {
            for (const id of run) segments.push({ kind: "row", id });
            continue;
        }
        let bucket: string[] = [];
        let current = -1;
        for (const id of run) {
            const b = Math.floor((nodes[id]?.chunk?.index ?? 0) / CHAPTER_GROUP_SIZE);
            if (bucket.length > 0 && b !== current) {
                segments.push(makeGroup(bucket, nodes));
                bucket = [];
            }
            current = b;
            bucket.push(id);
        }
        if (bucket.length > 0) segments.push(makeGroup(bucket, nodes));
    }
    return segments;
}

/**
 * The rows added to the end of the conversation on screen, which fade in: a message sent, the
 * answer that starts. The rows a conversation opens with, and a branch or an edit that replaces
 * the end of the path, appear as they are. The list mounts with the first message of a new
 * conversation, so a turn already running at mount makes its last two rows fresh, and a new
 * conversation keeps its first rows as fresh when it gets its id.
 *
 * @param conversationId - Id of the active conversation, or null while it is not saved yet
 * @param ids - Node ids of the active path
 * @param running - Whether a turn is in progress
 */
function useFreshRows(
    conversationId: string | null,
    ids: string[],
    running: boolean,
): ReadonlySet<string> {
    const [tracked, setTracked] = useState({
        conversationId,
        ids,
        fresh: new Set<string>(running ? ids.slice(-2) : []),
    });

    if (tracked.conversationId !== conversationId) {
        const continued = tracked.conversationId === null && tracked.ids.length === 0;
        setTracked({
            conversationId,
            ids,
            fresh: continued ? new Set(ids) : new Set(),
        });
    } else if (
        tracked.ids.length !== ids.length ||
        tracked.ids.some((id, index) => id !== ids[index])
    ) {
        const grown =
            ids.length > tracked.ids.length && tracked.ids.every((id, i) => id === ids[i]);
        const fresh = new Set(tracked.fresh);
        if (grown) for (const id of ids.slice(tracked.ids.length)) fresh.add(id);
        setTracked({ conversationId, ids, fresh });
    }

    return tracked.fresh;
}

/**
 * One spaced row of the active branch. Consecutive collapsed chapter rows pack
 * tightly together; the first chapter of a run keeps a little air below the
 * preceding bubble, and every other row keeps the usual gap. The first row of
 * the list gets no top margin so it does not start with dead space.
 *
 * @param id - Node id on the active path
 * @param prevId - Previous row's node id ("" for the first row)
 * @param fresh - Whether the row was added to the conversation on screen, so it fades in
 */
function MessageRowItem({ id, prevId, fresh }: { id: string; prevId: string; fresh: boolean }) {
    const node = useMessageNode(id);
    const prev = useMessageNode(prevId);
    const isChunk = node?.chunk?.kind === "chunk";
    const prevIsChunk = prev?.chunk?.kind === "chunk";
    const margin = !prevId ? "" : isChunk ? (prevIsChunk ? "mt-1" : "mt-4") : "mt-6";
    return (
        <div
            data-row-id={id}
            className={cn(
                "cv-auto",
                margin,
                fresh && "animate-preview-in motion-reduce:animate-none",
            )}
        >
            <MessageRow id={id} />
        </div>
    );
}

/**
 * Threshold in pixels for sticking to the bottom while streaming.
 * Flash milliseconds to draw attention to a revealed row or word.
 * Blink milliseconds for a single flash cycle (longer flashes simply blink more).
 * Scroll milliseconds to animate a reveal scroll.
 */
const STICK_THRESHOLD = 48;
const FLASH_MS = 2000;
const BLINK_MS = 1000;
const SCROLL_MS = 420;

// The list keeps following the bottom while an approval panel opens or folds, until its height held for this many frames or this many milliseconds passed.
const FOLLOW_STILL_FRAMES = 8;
const FOLLOW_MAX_MS = 1000;

/**
 * Ease-in-out curve for the reveal scroll.
 *
 * @param t - Progress from 0 to 1
 */
function easeInOut(t: number): number {
    return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

/**
 * Range over the first occurrence of a term inside an element, searched
 * case-insensitively within a single text node (enough for a word). Returns
 * null when the term is absent or straddles nodes.
 *
 * @param root - Element to search within
 * @param term - Text to locate
 */
function findTermRange(root: HTMLElement, term: string): Range | null {
    const needle = term.toLowerCase();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        const at = text.toLowerCase().indexOf(needle);
        if (at >= 0) {
            const range = document.createRange();
            range.setStart(node, at);
            range.setEnd(node, at + term.length);
            return range;
        }
    }
    return null;
}

/**
 * Wrap the first occurrence of a term inside an element in a transient, rounded
 * mark (transparent until animated) so the matched word itself can be scrolled
 * to and flashed. Returns null when the term cannot be isolated to one text node.
 *
 * @param container - Element holding the message text
 * @param term - Matched text to wrap
 */
function markTerm(container: HTMLElement, term: string): HTMLElement | null {
    const range = term ? findTermRange(container, term) : null;
    if (!range) return null;

    const mark = document.createElement("mark");
    mark.style.backgroundColor = "transparent";
    mark.style.color = "inherit";
    mark.style.borderRadius = "0.2rem";
    try {
        range.surroundContents(mark);
        return mark;
    } catch {
        return null;
    }
}

/**
 * Pulse a target's background with the Web Animations API, fading in then out
 * about once per BLINK_MS so a longer flash simply blinks more. When the target
 * is a transient mark, unwrap it once the animation ends. No CSS rule involved.
 *
 * @param target - Element to flash (a mark around the word, or the row)
 * @param isMark - Whether target is a transient mark to unwrap afterwards
 * @returns The running animation, so a later reveal can cancel it
 */
function playFlash(target: HTMLElement, isMark: boolean): Animation {
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--primary").trim();
    const tint = accent
        ? `color-mix(in oklch, ${accent} 40%, transparent)`
        : "rgba(250, 204, 21, 0.5)";
    const blinks = Math.max(1, Math.round(FLASH_MS / BLINK_MS));
    const keyframes = [
        { backgroundColor: "transparent" },
        { backgroundColor: tint },
        { backgroundColor: "transparent" },
    ];
    const options: KeyframeAnimationOptions = {
        duration: FLASH_MS / blinks,
        iterations: blinks,
        easing: "ease-in-out",
    };

    if (isMark) {
        const halo = "0 0 0 0.2em";
        const animation = target.animate(
            [
                { backgroundColor: "transparent", boxShadow: `${halo} transparent` },
                { backgroundColor: tint, boxShadow: `${halo} ${tint}` },
                { backgroundColor: "transparent", boxShadow: `${halo} transparent` },
            ],
            options,
        );
        const restore = () => {
            const parent = target.parentNode;
            if (!parent) return;
            while (target.firstChild) parent.insertBefore(target.firstChild, target);
            parent.removeChild(target);
            parent.normalize();
        };
        animation.addEventListener("finish", restore);
        animation.addEventListener("cancel", restore);
        return animation;
    }

    const prevPosition = target.style.position;
    if (getComputedStyle(target).position === "static") target.style.position = "relative";

    const overlay = document.createElement("div");
    overlay.style.position = "absolute";
    overlay.style.insetBlock = "0";
    overlay.style.insetInline = "0.5rem";
    overlay.style.borderRadius = "0.5rem";
    overlay.style.pointerEvents = "none";

    const animation = overlay.animate(keyframes, options);
    target.appendChild(overlay);

    const restore = () => {
        overlay.remove();
        target.style.position = prevPosition;
    };
    animation.addEventListener("finish", restore);
    animation.addEventListener("cancel", restore);
    return animation;
}

interface MessageListProps {
    topInset?: number;
    bottomInset?: number;
    pillInset?: number;
    widthClass?: string;
}

/**
 * Scrollable message list of the active branch: sticks to the bottom while
 * streaming, detaches when the user scrolls up and offers a jump-back pill.
 * A step inside a tool flow has no row of its own, so it is found through the
 * flow's data-row-ids attribute.
 *
 * @param topInset - Height of a floating top bar, so messages scroll under it rather than being cut
 * @param bottomInset - Height of the composer, so the list doesn't scroll under it
 * @param pillInset - Height of the jump-back pill, so it doesn't overlap the list
 * @param widthClass - Max-width utility for the content column (default max-w-3xl)
 */
export function MessageList({
    topInset = 0,
    bottomInset = 0,
    pillInset = 0,
    widthClass = "max-w-3xl",
}: MessageListProps) {
    const t = useTranslations("chat");
    const chat = useChatInstance();
    const { store } = chat;
    const ids = useActivePathIds();
    const conversationId = useStore(store, (state) => state.conversationId);
    const running = useStore(store, (state) => state.running);
    const fresh = useFreshRows(conversationId, ids, running);
    const containerRef = useRef<HTMLDivElement>(null);
    const stickRef = useRef(true);
    const lastTopRef = useRef(0);
    const flashRef = useRef<Animation | null>(null);
    const [showJump, setShowJump] = useState(false);

    // The pill stays mounted while it fades out; its animation end unmounts it.
    const [jumpMounted, setJumpMounted] = useState(false);
    if (showJump && !jumpMounted) setJumpMounted(true);

    const revealTarget = useStore(store, (state) => state.revealTarget);
    const streamTick = useStore(
        store,
        (state) => state.streaming.content.length + state.streaming.reasoning.length,
    );
    const chunking = useStore(store, (state) => Boolean(state.chunking?.active));
    const streamingNodeId = useStore(store, (state) => state.streaming.nodeId);
    const agentTick = useStore(store, (state) =>
        state.agent ? `${state.agent.step}:${state.agent.phase}:${state.agent.callId}` : "",
    );
    const plan = useStore(store, (state) => JSON.stringify(planSegments(ids, state.nodes)));
    const segments = useMemo(() => JSON.parse(plan) as ListSegment[], [plan]);

    const scrollToBottom = useCallback((behavior: ScrollBehavior) => {
        const el = containerRef.current;
        if (el) el.scrollTo({ top: el.scrollHeight, behavior });
        stickRef.current = true;
        setShowJump(false);
    }, []);

    useEffect(() => {
        if (stickRef.current && !revealTarget) scrollToBottom("auto");
    }, [ids, streamTick, agentTick, bottomInset, scrollToBottom, revealTarget]);

    useEffect(() => {
        if (!agentTick) return;

        let frame = 0;
        let height = -1;
        let still = 0;
        const until = performance.now() + FOLLOW_MAX_MS;
        const follow = () => {
            const el = containerRef.current;
            if (!el || !stickRef.current) return;
            still = el.scrollHeight === height ? still + 1 : 0;
            height = el.scrollHeight;
            el.scrollTop = height;
            if (still < FOLLOW_STILL_FRAMES && performance.now() < until) {
                frame = requestAnimationFrame(follow);
            }
        };
        frame = requestAnimationFrame(follow);
        return () => cancelAnimationFrame(frame);
    }, [agentTick]);

    useEffect(() => {
        if (!revealTarget) return;

        const { nodeId, term } = revealTarget;
        flashRef.current?.cancel();
        let cancelled = false;
        let frames = 0;

        const targetTop = (el: HTMLElement, box: HTMLDivElement) => {
            const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top;
            const visible = box.clientHeight - bottomInset;
            return Math.max(0, box.scrollTop + top + el.offsetHeight / 2 - visible / 2);
        };

        const animateTo = (el: HTMLElement, isMark: boolean) => {
            const box = containerRef.current;
            if (!box) {
                flashRef.current = playFlash(el, isMark);
                chat.clearRevealTarget();
                return;
            }
            const startTop = box.scrollTop;
            let startAt: number | null = null;

            const step = (now: number) => {
                if (cancelled) return;
                if (startAt === null) startAt = now;

                const t = Math.min(1, (now - startAt) / SCROLL_MS);
                box.scrollTop = startTop + (targetTop(el, box) - startTop) * easeInOut(t);
                if (t < 1) {
                    requestAnimationFrame(step);
                } else {
                    box.scrollTop = targetTop(el, box);
                    flashRef.current = playFlash(el, isMark);
                    chat.clearRevealTarget();
                }
            };
            requestAnimationFrame(step);
        };

        const find = () => {
            if (cancelled) return;

            const row =
                containerRef.current?.querySelector<HTMLElement>(`[data-row-id="${nodeId}"]`) ??
                containerRef.current?.querySelector<HTMLElement>(`[data-row-ids~="${nodeId}"]`);
            const mark = row ? markTerm(row, term) : null;
            if (mark) {
                stickRef.current = false;
                animateTo(mark, true);
            } else if (frames++ < 60) {
                requestAnimationFrame(find);
            } else if (row) {
                stickRef.current = false;
                animateTo(row, false);
            } else {
                chat.clearRevealTarget();
            }
        };
        requestAnimationFrame(find);
        return () => {
            cancelled = true;
        };
    }, [revealTarget, chat, bottomInset]);

    const handleScroll = () => {
        const el = containerRef.current;
        if (!el) return;

        const previous = lastTopRef.current;
        lastTopRef.current = el.scrollTop;
        const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD;

        // Content that grows after a scroll to the bottom is not the reader leaving it: only going up detaches
        if (atBottom) {
            stickRef.current = true;
            setShowJump(false);
        } else if (el.scrollTop < previous) {
            stickRef.current = false;
            setShowJump(true);
        }
    };

    return (
        <div className="relative min-h-0 min-w-0 flex-1">
            <div
                ref={containerRef}
                onScroll={handleScroll}
                className="h-full overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable_both-edges]"
                role="log"
                aria-live="polite"
            >
                <div
                    className={cn("mx-auto flex flex-col px-4", widthClass)}
                    style={{
                        paddingTop: topInset + 24,
                        paddingBottom:
                            bottomInset +
                            24 +
                            (chunking ? Math.max(0, pillInset - bottomInset) : 0),
                    }}
                >
                    {(() => {
                        const prevOf = new Map<string, string>();
                        ids.forEach((id, i) => prevOf.set(id, i === 0 ? "" : ids[i - 1]));
                        let lastGroup = -1;
                        segments.forEach((seg, i) => {
                            if (seg.kind === "group") lastGroup = i;
                        });
                        return segments.map((seg, i) =>
                            seg.kind === "row" ? (
                                <MessageRowItem
                                    key={seg.id}
                                    id={seg.id}
                                    prevId={prevOf.get(seg.id) ?? ""}
                                    fresh={fresh.has(seg.id)}
                                />
                            ) : seg.kind === "flow" ? (
                                <div key={`flow-${seg.ids[0]}`} className={cn(i > 0 && "mt-6")}>
                                    <ToolFlow ids={seg.ids} />
                                </div>
                            ) : (
                                <ChapterGroup
                                    key={`group-${seg.ids[0]}`}
                                    ids={seg.ids}
                                    start={seg.start}
                                    end={seg.end}
                                    active={
                                        (streamingNodeId !== null &&
                                            seg.ids.includes(streamingNodeId)) ||
                                        (chunking && i === lastGroup)
                                    }
                                    first={i === 0}
                                />
                            ),
                        );
                    })()}
                </div>
            </div>
            {jumpMounted && (
                <div
                    data-state={showJump ? "open" : "closed"}
                    aria-hidden={showJump ? undefined : true}
                    inert={!showJump}
                    className="absolute inset-x-0 flex justify-center duration-200 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 data-[state=closed]:pointer-events-none motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0 motion-safe:data-[state=closed]:slide-out-to-bottom-2 motion-safe:data-[state=closed]:fill-mode-forwards motion-reduce:data-[state=closed]:invisible"
                    style={{ bottom: pillInset + 12 }}
                    onAnimationEnd={(event) => {
                        if (event.target === event.currentTarget && !showJump) {
                            setJumpMounted(false);
                        }
                    }}
                >
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="rounded-bubble shadow-raised"
                        onClick={() => scrollToBottom("smooth")}
                    >
                        <ArrowDown aria-hidden="true" />
                        {t("scrollToBottom")}
                    </Button>
                </div>
            )}
        </div>
    );
}
