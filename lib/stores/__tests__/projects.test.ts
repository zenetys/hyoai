import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Project } from "../../../types/projects";
import { StorageQuotaError } from "../../storage/adapter";
import { localStorageAdapter } from "../../storage/local";
import { flushKey, hasPendingWrite, loadJson } from "../../storage/persistence";
import {
    createProject,
    getProject,
    hydrateProjects,
    projectsStore,
    removeProject,
    updateProject,
} from "../projects";

// Only the read is replaced: the queue of writes stays the real one.
vi.mock("@/lib/storage/persistence", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/storage/persistence")>()),
    loadJson: vi.fn(),
}));

describe("projects store", () => {
    beforeEach(() => {
        projectsStore.setState({ projects: [], hydrated: false });
    });

    it("creates a project with a trimmed name", () => {
        const project = createProject({ name: "  New project  " });

        expect(project).not.toBeNull();
        expect(project?.name).toBe("New project");
        expect(getProject(project?.id ?? "")).toEqual(project);
    });

    it("refuses a blank name", () => {
        expect(createProject({ name: "   " })).toBeNull();
        expect(projectsStore.getState().projects).toEqual([]);
    });

    it("keeps the creation order", () => {
        const first = createProject({ name: "A" });
        const second = createProject({ name: "B" });

        expect(projectsStore.getState().projects.map((project) => project.id)).toEqual([
            first?.id,
            second?.id,
        ]);
    });

    it("updates the fields of a project", () => {
        const project = createProject({ name: "A" });
        if (!project) throw new Error("project not created");
        updateProject(project.id, {
            name: "B",
            defaultModelId: "local",
            systemPrompt: "Sois bref.",
        });

        expect(getProject(project.id)).toMatchObject({
            name: "B",
            defaultModelId: "local",
            systemPrompt: "Sois bref.",
        });
    });

    it("never changes the id or the creation date", () => {
        const project = createProject({ name: "A" });
        if (!project) throw new Error("project not created");
        const forged = { id: "other", createdAt: 1 } as unknown as Parameters<
            typeof updateProject
        >[1];
        updateProject(project.id, forged);

        expect(getProject(project.id)).toEqual(project);
        expect(getProject("other")).toBeNull();
    });

    it("ignores a blank name in a patch", () => {
        const project = createProject({ name: "A" });
        if (!project) throw new Error("project not created");
        updateProject(project.id, { name: "  " });

        expect(getProject(project.id)?.name).toBe("A");
    });

    it("clears the prompt and the default model when they are emptied", () => {
        const project = createProject({ name: "A", systemPrompt: "x", defaultModelId: "m" });
        if (!project) throw new Error("project not created");
        updateProject(project.id, { systemPrompt: "", defaultModelId: undefined });

        const stored = getProject(project.id);
        expect(stored).not.toHaveProperty("systemPrompt");
        expect(stored).not.toHaveProperty("defaultModelId");
    });

    it("removes a project", () => {
        const project = createProject({ name: "A" });
        if (!project) throw new Error("project not created");
        removeProject(project.id);

        expect(getProject(project.id)).toBeNull();
    });
});

describe("hydrateProjects", () => {
    const stored: Project[] = [{ id: "s", name: "Stored", createdAt: 1 }];

    beforeEach(async () => {
        // Writes queued by the tests above must not leak into these.
        await flushKey("lc:projects");
        projectsStore.setState({ projects: [], hydrated: false });
        vi.mocked(loadJson).mockReset();
        vi.mocked(loadJson).mockResolvedValue(stored);
    });

    it("loads and cleans the stored list", async () => {
        vi.mocked(loadJson).mockResolvedValue([...stored, { id: "s" }, { name: "no id" }]);
        await hydrateProjects();

        expect(projectsStore.getState().projects).toEqual(stored);
        expect(projectsStore.getState().hydrated).toBe(true);
    });

    it("keeps a project created here and those of another tab", async () => {
        const project = createProject({ name: "Local" });
        expect(hasPendingWrite("lc:projects")).toBe(true);

        await hydrateProjects();

        expect(projectsStore.getState().projects).toEqual([...stored, project]);
        expect(projectsStore.getState().hydrated).toBe(true);
    });

    it("keeps a local delete that is still waiting for its write", async () => {
        projectsStore.setState({ projects: stored });
        removeProject("s");

        await hydrateProjects();

        expect(projectsStore.getState().projects).toEqual([]);
    });

    it("keeps a name changed here and the fields another tab changed", async () => {
        projectsStore.setState({ projects: stored });
        updateProject("s", { name: "Here" });
        vi.mocked(loadJson).mockResolvedValue([{ ...stored[0], systemPrompt: "There" }]);

        await hydrateProjects();

        expect(projectsStore.getState().projects).toEqual([
            { id: "s", name: "Here", createdAt: 1, systemPrompt: "There" },
        ]);
    });

    it("empties a field emptied here even when another tab still has it", async () => {
        const full = { ...stored[0], systemPrompt: "x", defaultModelId: "m" };
        const other = { id: "o", name: "Other", createdAt: 2 };
        projectsStore.setState({ projects: [full] });
        updateProject("s", { systemPrompt: "", defaultModelId: undefined });
        vi.mocked(loadJson).mockResolvedValue([full, other]);

        await hydrateProjects();

        expect(projectsStore.getState().projects).toEqual([...stored, other]);
    });

    it("leaves alone the fields a saved draft does not change", async () => {
        projectsStore.setState({ projects: stored });
        updateProject("s", {
            name: "Here",
            systemPrompt: undefined,
            defaultModelId: undefined,
            contextInstructions: undefined,
            overflowStrategy: undefined,
        });
        vi.mocked(loadJson).mockResolvedValue([
            { ...stored[0], systemPrompt: "There", contextInstructions: false },
        ]);

        await hydrateProjects();

        expect(projectsStore.getState().projects).toEqual([
            {
                id: "s",
                name: "Here",
                createdAt: 1,
                systemPrompt: "There",
                contextInstructions: false,
            },
        ]);
    });

    it("keeps a project created here while its write waits for room in a full storage", async () => {
        const full = vi
            .spyOn(localStorageAdapter, "set")
            .mockRejectedValue(new StorageQuotaError("full"));
        const project = createProject({ name: "Local" });
        await flushKey("lc:projects");
        expect(hasPendingWrite("lc:projects")).toBe(true);
        vi.mocked(loadJson).mockResolvedValue([{ id: "o", name: "Other", createdAt: 2 }]);

        await hydrateProjects();

        expect(projectsStore.getState().projects.map((entry) => entry.id)).toEqual([
            "o",
            project?.id,
        ]);
        full.mockRestore();
    });

    it("drops a project another tab removed, even one renamed here", async () => {
        projectsStore.setState({ projects: stored });
        updateProject("s", { name: "Here" });
        vi.mocked(loadJson).mockResolvedValue([]);

        await hydrateProjects();

        expect(projectsStore.getState().projects).toEqual([]);
    });

    it("keeps the changes made to a project created here", async () => {
        const project = createProject({ name: "A" });
        if (!project) throw new Error("project not created");
        updateProject(project.id, { name: "B" });

        await hydrateProjects();

        expect(projectsStore.getState().projects).toEqual([...stored, { ...project, name: "B" }]);
    });

    it("keeps a project created while the read was running", async () => {
        let project: ReturnType<typeof createProject> = null;
        vi.mocked(loadJson).mockImplementation(async () => {
            project = createProject({ name: "Local" });
            return stored;
        });

        await hydrateProjects();

        expect(projectsStore.getState().projects).toEqual([...stored, project]);
    });

    it("follows another tab once the local write has reached storage", async () => {
        createProject({ name: "Local" });
        await flushKey("lc:projects");

        await hydrateProjects();

        expect(projectsStore.getState().projects).toEqual(stored);
    });

    it("leaves the store untouched when the stored list equals the current one", async () => {
        await hydrateProjects();
        const before = projectsStore.getState();
        const listener = vi.fn();
        const unsubscribe = projectsStore.subscribe(listener);

        await hydrateProjects();
        unsubscribe();

        expect(listener).not.toHaveBeenCalled();
        expect(projectsStore.getState()).toBe(before);
    });
});
