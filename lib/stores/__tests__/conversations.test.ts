import { beforeEach, describe, expect, it, vi } from "vitest";

import { StorageQuotaError } from "../../storage/adapter";
import { localStorageAdapter } from "../../storage/local";
import { flushKey, hasPendingWrite, loadJson } from "../../storage/persistence";
import {
    assignProject,
    conversationsStore,
    detachProject,
    hydrateConversations,
    patchMeta,
    removeMetas,
    upsertMeta,
} from "../conversations";

// Only the read is replaced: the queue of writes stays the real one.
vi.mock("@/lib/storage/persistence", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/storage/persistence")>()),
    loadJson: vi.fn(),
}));

/**
 * A conversation meta for the index, titled by its id.
 *
 * @param id - Identifier of the conversation
 * @param projectId - Project the conversation belongs to, none when it is loose
 * @returns The meta
 */
function meta(id: string, projectId?: string) {
    return { id, title: id, pinned: false, createdAt: 1, lastModified: 1, projectId };
}

describe("conversations store", () => {
    beforeEach(() => {
        conversationsStore.setState({ index: [], hydrated: false });
    });

    it("removes several metas at once", () => {
        upsertMeta(meta("a"));
        upsertMeta(meta("b"));
        upsertMeta(meta("c"));

        removeMetas(["a", "c", "missing"]);

        expect(conversationsStore.getState().index.map((entry) => entry.id)).toEqual(["b"]);
    });

    it("detaches only the conversations of the project", () => {
        upsertMeta(meta("a", "p"));
        upsertMeta(meta("b", "q"));
        upsertMeta(meta("c"));

        detachProject("p");

        const index = conversationsStore.getState().index;
        expect(index.map((entry) => entry.projectId)).toEqual([undefined, "q", undefined]);
        expect(JSON.stringify(index[0])).not.toContain("projectId");
    });

    it("puts several conversations into a project and counts those that moved", () => {
        upsertMeta({ ...meta("a"), pinned: true, lastModified: 7 });
        upsertMeta(meta("b", "q"));
        upsertMeta(meta("c", "p"));
        upsertMeta(meta("d"));

        const moved = assignProject(["a", "b", "c", "missing"], "p");

        expect(moved).toBe(2);
        const index = conversationsStore.getState().index;
        expect(index.map((entry) => entry.projectId)).toEqual(["p", "p", "p", undefined]);
        expect(index[0]).toMatchObject({ pinned: true, lastModified: 7 });
    });

    it("writes nothing when no conversation changes project", async () => {
        upsertMeta(meta("a", "p"));
        await flushKey("lc:convs");
        const before = conversationsStore.getState().index;

        expect(assignProject(["a", "missing"], "p")).toBe(0);

        expect(conversationsStore.getState().index).toBe(before);
        expect(hasPendingWrite("lc:convs")).toBe(false);
    });
});

describe("hydrateConversations", () => {
    beforeEach(async () => {
        // Writes queued by the tests above must not leak into these.
        await flushKey("lc:convs");
        conversationsStore.setState({ index: [], hydrated: false });
        vi.mocked(loadJson).mockReset();
    });

    /**
     * Make the next read of storage return what another tab wrote.
     *
     * @param index - Index the other tab wrote
     */
    function stored(index: unknown) {
        vi.mocked(loadJson).mockResolvedValue(index);
    }

    /**
     * Ids of the index in memory, with the project of each.
     *
     * @returns One "id:project" entry per conversation, "-" for none
     */
    function shown(): string[] {
        return conversationsStore
            .getState()
            .index.map((entry) => `${entry.id}:${entry.projectId ?? "-"}`);
    }

    it("loads the stored index", async () => {
        stored([meta("s")]);

        await hydrateConversations();

        expect(conversationsStore.getState().index).toEqual([meta("s")]);
        expect(conversationsStore.getState().hydrated).toBe(true);
    });

    it("reads an empty index when storage holds something else", async () => {
        stored({ not: "a list" });

        await hydrateConversations();

        expect(conversationsStore.getState().index).toEqual([]);
    });

    it("keeps a move waiting for its write and what another tab added", async () => {
        conversationsStore.setState({ index: [meta("a"), meta("b")], hydrated: true });
        patchMeta("a", { projectId: "p" });
        expect(hasPendingWrite("lc:convs")).toBe(true);
        stored([meta("a"), meta("b"), meta("n")]);

        await hydrateConversations();

        expect(shown()).toEqual(["a:p", "b:-", "n:-"]);
    });

    it("keeps the fields another tab changed on a conversation moved here", async () => {
        conversationsStore.setState({ index: [meta("a")], hydrated: true });
        patchMeta("a", { projectId: "p" });
        stored([{ ...meta("a"), title: "Renamed" }]);

        await hydrateConversations();

        expect(conversationsStore.getState().index).toEqual([
            { ...meta("a", "p"), title: "Renamed" },
        ]);
    });

    it("drops what another tab removed, even a conversation changed here", async () => {
        conversationsStore.setState({ index: [meta("a"), meta("b")], hydrated: true });
        patchMeta("a", { projectId: "p" });
        stored([meta("b")]);

        await hydrateConversations();

        expect(shown()).toEqual(["b:-"]);
    });

    it("keeps a conversation added here and drops one removed here", async () => {
        conversationsStore.setState({ index: [meta("a"), meta("b")], hydrated: true });
        upsertMeta(meta("c"));
        removeMetas(["b"]);
        stored([meta("a"), meta("b"), meta("n")]);

        await hydrateConversations();

        expect(shown()).toEqual(["a:-", "n:-", "c:-"]);
    });

    it("keeps conversations put into a project here", async () => {
        conversationsStore.setState({ index: [meta("a"), meta("b")], hydrated: true });
        assignProject(["a", "b"], "p");
        stored([meta("a"), meta("b"), meta("n")]);

        await hydrateConversations();

        expect(shown()).toEqual(["a:p", "b:p", "n:-"]);
    });

    it("keeps a project detached here", async () => {
        conversationsStore.setState({ index: [meta("a", "p"), meta("b", "q")], hydrated: true });
        detachProject("p");
        stored([meta("a", "p"), meta("b", "q")]);

        await hydrateConversations();

        expect(shown()).toEqual(["a:-", "b:q"]);
    });

    it("keeps a change made while the read was running", async () => {
        conversationsStore.setState({ index: [meta("a")], hydrated: true });
        vi.mocked(loadJson).mockImplementation(async () => {
            patchMeta("a", { projectId: "p" });
            return [meta("a")];
        });

        await hydrateConversations();

        expect(shown()).toEqual(["a:p"]);
    });

    it("keeps a move while its write waits for room in a full storage", async () => {
        conversationsStore.setState({ index: [meta("a")], hydrated: true });
        const full = vi
            .spyOn(localStorageAdapter, "set")
            .mockRejectedValue(new StorageQuotaError("full"));
        patchMeta("a", { projectId: "p" });
        await flushKey("lc:convs");
        expect(hasPendingWrite("lc:convs")).toBe(true);
        stored([meta("a"), meta("n")]);

        await hydrateConversations();

        expect(shown()).toEqual(["a:p", "n:-"]);
        full.mockRestore();
    });

    it("follows another tab once the local write has reached storage", async () => {
        conversationsStore.setState({ index: [meta("a")], hydrated: true });
        patchMeta("a", { projectId: "p" });
        await flushKey("lc:convs");
        stored([meta("a")]);

        await hydrateConversations();

        expect(shown()).toEqual(["a:-"]);
    });
});
