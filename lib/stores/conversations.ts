import { loadJson, scheduleJson } from "@/lib/storage/persistence";
import { createStore } from "@/lib/store";
import type { ConversationMeta } from "@/types/chat";
import { STORAGE_KEYS } from "@/types/storage";

// Lightweight conversation index; message trees live in their own keys.
interface ConversationsState {
    index: ConversationMeta[];
    hydrated: boolean;
}

export const conversationsStore = createStore<ConversationsState>({
    index: [],
    hydrated: false,
});

/**
 * A change to one conversation of the index that storage does not hold yet: fields patched on
 * a conversation storage has, a conversation added here, or a conversation removed here.
 */
type LocalEdit =
    | { kind: "patch"; fields: Partial<ConversationMeta> }
    | { kind: "add"; meta: ConversationMeta }
    | { kind: "remove" };

// Changes made here since the last write of the index, by conversation id.
const localEdits = new Map<string, LocalEdit>();

/**
 * Remember fields changed on a conversation until the index is written. Fields changed on a
 * conversation added here update it, and a removed conversation stays removed.
 *
 * @param id - Conversation id
 * @param fields - Fields changed
 */
function recordPatch(id: string, fields: Partial<ConversationMeta>): void {
    const previous = localEdits.get(id);
    if (previous?.kind === "remove") return;
    if (previous?.kind === "add") {
        localEdits.set(id, { kind: "add", meta: { ...previous.meta, ...fields } });
        return;
    }
    localEdits.set(id, { kind: "patch", fields: { ...previous?.fields, ...fields } });
}

/**
 * Apply the changes made here and not written yet over an index read from storage. A
 * conversation that another tab removed stays removed, even when its fields changed here, and
 * one that it added is kept.
 *
 * @param stored - Index read from storage
 * @returns The index to show
 */
function withLocalEdits(stored: ConversationMeta[]): ConversationMeta[] {
    if (localEdits.size === 0) return stored;
    const index: ConversationMeta[] = [];
    for (const meta of stored) {
        const edit = localEdits.get(meta.id);
        if (!edit) index.push(meta);
        else if (edit.kind === "patch") index.push({ ...meta, ...edit.fields });
        else if (edit.kind === "add") index.push(edit.meta);
    }
    const known = new Set(stored.map((meta) => meta.id));
    for (const [id, edit] of localEdits) {
        if (edit.kind === "add" && !known.has(id)) index.push(edit.meta);
    }
    return index;
}

/**
 * Load the conversation index from storage. The changes made here and not written yet are
 * applied over it: a conversation moved here while another tab wrote the index stays moved,
 * and what the other tab added or removed is kept. The queued write then stores both, and the
 * other tab reads them back.
 */
export async function hydrateConversations(): Promise<void> {
    const stored = await loadJson<ConversationMeta[]>(STORAGE_KEYS.conversationsIndex);
    conversationsStore.setState({
        index: withLocalEdits(Array.isArray(stored) ? stored : []),
        hydrated: true,
    });
}

// Changes carried by the write in flight, dropped from the record once it reached storage.
let sent = new Map<string, LocalEdit>();

/**
 * Schedule the debounced write of the index. The changes made here stay on record until the
 * write has reached storage, so a write that fails on a full storage keeps them for the next
 * read of another tab.
 */
function persistIndex(): void {
    scheduleJson(
        STORAGE_KEYS.conversationsIndex,
        () => {
            sent = new Map(localEdits);
            return conversationsStore.getState().index;
        },
        undefined,
        () => {
            // A change made since is a newer object and stays on record
            for (const [id, edit] of sent) {
                if (localEdits.get(id) === edit) localEdits.delete(id);
            }
        },
    );
}

/**
 * Sort metas for display: pinned first, then most recently modified.
 *
 * @param index - Conversation metas
 * @returns New sorted array
 */
export function sortMetas(index: ConversationMeta[]): ConversationMeta[] {
    return [...index].sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.lastModified - a.lastModified;
    });
}

/**
 * Insert or replace a conversation meta and persist the index.
 *
 * @param meta - Meta to upsert
 */
export function upsertMeta(meta: ConversationMeta): void {
    if (getMeta(meta.id)) recordPatch(meta.id, meta);
    else localEdits.set(meta.id, { kind: "add", meta });
    conversationsStore.setState((state) => {
        const exists = state.index.some((entry) => entry.id === meta.id);
        return {
            index: exists
                ? state.index.map((entry) => (entry.id === meta.id ? meta : entry))
                : [...state.index, meta],
        };
    });
    persistIndex();
}

/**
 * Patch a conversation meta in place and persist the index.
 *
 * @param id - Conversation id
 * @param patch - Fields to update
 */
export function patchMeta(id: string, patch: Partial<ConversationMeta>): void {
    recordPatch(id, patch);
    conversationsStore.setState((state) => ({
        index: state.index.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
    }));
    persistIndex();
}

/**
 * Remove a conversation meta from the index and persist it.
 *
 * @param id - Conversation id
 */
export function removeMeta(id: string): void {
    localEdits.set(id, { kind: "remove" });
    conversationsStore.setState((state) => ({
        index: state.index.filter((entry) => entry.id !== id),
    }));
    persistIndex();
}

/**
 * Remove several conversation metas from the index with a single write.
 *
 * @param ids - Conversation ids
 */
export function removeMetas(ids: string[]): void {
    if (ids.length === 0) return;
    const gone = new Set(ids);
    for (const id of gone) localEdits.set(id, { kind: "remove" });
    conversationsStore.setState((state) => ({
        index: state.index.filter((entry) => !gone.has(entry.id)),
    }));
    persistIndex();
}

/**
 * Make every conversation of a project loose, with a single write.
 *
 * @param projectId - Project being deleted
 */
export function detachProject(projectId: string): void {
    for (const entry of conversationsStore.getState().index) {
        if (entry.projectId === projectId) recordPatch(entry.id, { projectId: undefined });
    }
    conversationsStore.setState((state) => ({
        index: state.index.map((entry) =>
            entry.projectId === projectId ? { ...entry, projectId: undefined } : entry,
        ),
    }));
    persistIndex();
}

/**
 * Put several conversations into a project with a single write. The pin and the modification
 * date stay; ids missing from the index and conversations already in the project are skipped.
 *
 * @param ids - Conversation ids
 * @param projectId - Target project
 * @returns How many conversations changed project
 */
export function assignProject(ids: string[], projectId: string): number {
    const wanted = new Set(ids);
    let moved = 0;
    const index = conversationsStore.getState().index.map((entry) => {
        if (!wanted.has(entry.id) || entry.projectId === projectId) return entry;
        moved++;
        recordPatch(entry.id, { projectId });
        return { ...entry, projectId };
    });
    if (moved === 0) return 0;
    conversationsStore.setState({ index });
    persistIndex();
    return moved;
}

/**
 * Read a meta from the index.
 *
 * @param id - Conversation id
 */
export function getMeta(id: string): ConversationMeta | null {
    return conversationsStore.getState().index.find((entry) => entry.id === id) ?? null;
}
