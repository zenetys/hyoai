"use client";

import { useEffect, useMemo, useState } from "react";

import { useStore } from "@/hooks/useStore";
import { activeChatStore } from "@/lib/chat/foreground";
import { searchContent } from "@/lib/conversations/search";
import { inScope } from "@/lib/conversations/sidebar";
import { conversationsStore, sortMetas } from "@/lib/stores/conversations";
import type { ConversationMeta } from "@/types/chat";

/**
 * Debounced content search and title filtering for the sidebar.
 * Minimum query length is 2 characters, to avoid spamming the content index with
 * short queries that will match too many conversations. The content index is built
 * lazily, so the first search may be slow.
 */
const CONTENT_SEARCH_DEBOUNCE_MS = 150;
const MIN_CONTENT_QUERY = 2;

/**
 * One content search hit for the sidebar: the conversation meta plus the
 * snippet (split around the match for highlighting) and the matched node id.
 */
export interface ContentSearchHit {
    meta: ConversationMeta;
    nodeId: string;
    snippet: { before: string; match: string; after: string };
}

/**
 * Title and body matches for one query, kept separate so the UI can group them.
 *
 * @param titleMatches - Conversations whose title matched the query
 * @param contentMatches - Content search hits whose body matched the query
 * @param pending - The content search of the current query has not answered yet
 */
export interface ConversationSearchResults {
    titleMatches: ConversationMeta[];
    contentMatches: ContentSearchHit[];
    pending: boolean;
}

/**
 * Sorted (pinned first, then most recent) and optionally title-filtered
 * conversation list for the sidebar, optionally restricted to one project.
 *
 * @param filter - Case-insensitive title filter, empty for all
 * @param projectId - Project to restrict the list to, omitted for every conversation
 * @returns The matching conversations, in sidebar order
 */
export function useConversationList(filter = "", projectId?: string): ConversationMeta[] {
    const index = useStore(conversationsStore, (state) => state.index);
    return useMemo(() => {
        const scoped = sortMetas(index).filter((meta) => inScope(meta, projectId));
        const query = filter.trim().toLowerCase();
        if (!query) return scoped;
        return scoped.filter((meta) => meta.title.toLowerCase().includes(query));
    }, [index, filter, projectId]);
}

/**
 * Title and content search over all conversations. Titles are filtered
 * synchronously from the in-memory index; bodies are scanned asynchronously
 * (debounced) through the lazily built content index, excluding conversations
 * already surfaced by their title.
 *
 * @param filter - Case-insensitive query, empty for the full title list
 * @param projectId - Project to restrict titles and contents to, omitted for every conversation
 * @returns The title and content matches, and whether the content search is still pending
 */
export function useConversationSearch(filter = "", projectId?: string): ConversationSearchResults {
    const index = useStore(conversationsStore, (state) => state.index);
    const titleMatches = useConversationList(filter, projectId);

    // The hits and the query they answer, so the pending state follows from one value
    const [resolved, setResolved] = useState<{ query: string; hits: ContentSearchHit[] }>({
        query: "",
        hits: [],
    });
    const query = filter.trim().toLowerCase();
    const active = query.length >= MIN_CONTENT_QUERY;

    useEffect(() => {
        if (!active) {
            return;
        }
        let cancelled = false;
        const timer = setTimeout(() => {
            void searchContent(query)
                .then((hits) => {
                    if (cancelled) return;
                    const metaById = new Map(index.map((meta) => [meta.id, meta]));
                    const titleIds = new Set(titleMatches.map((meta) => meta.id));
                    const enriched = hits
                        .map((hit): ContentSearchHit | null => {
                            const meta = metaById.get(hit.convId);
                            if (!meta || titleIds.has(meta.id) || !inScope(meta, projectId))
                                return null;
                            return {
                                meta,
                                nodeId: hit.nodeId,
                                snippet: { before: hit.before, match: hit.match, after: hit.after },
                            };
                        })
                        .filter((hit): hit is ContentSearchHit => hit !== null)
                        .sort((a, b) => b.meta.lastModified - a.meta.lastModified);
                    setResolved({ query, hits: enriched });
                })
                .catch(() => {
                    // A failed search settles with no hit, so the pending state cannot stay stuck
                    if (!cancelled) setResolved({ query, hits: [] });
                });
        }, CONTENT_SEARCH_DEBOUNCE_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [query, active, index, titleMatches, projectId]);

    return {
        titleMatches,
        contentMatches: active ? resolved.hits : [],
        pending: active && resolved.query !== query,
    };
}

/**
 * Id of the conversation currently open in the chat view. Reads the active
 * foreground instance, then that instance's live conversation id, so it tracks
 * both conversation switches and a new chat gaining its id on first send.
 */
export function useActiveConversationId(): string | null {
    const instance = useStore(activeChatStore, (state) => state.instance);
    return useStore(instance.store, (state) => state.conversationId);
}
