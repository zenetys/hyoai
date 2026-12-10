import { sanitizeProject, sanitizeProjects } from "@/lib/conversations/projects";
import { newId } from "@/lib/id";
import { loadJson, scheduleJson } from "@/lib/storage/persistence";
import { createStore } from "@/lib/store";
import type { Project } from "@/types/projects";
import { STORAGE_KEYS } from "@/types/storage";

// Projects in creation order; conversations point at them by id.
interface ProjectsState {
    projects: Project[];
    hydrated: boolean;
}

export const projectsStore = createStore<ProjectsState>({
    projects: [],
    hydrated: false,
});

/**
 * A change to one project that storage does not hold yet: fields changed on a project storage
 * has, a project created here, or a project removed here.
 */
type LocalEdit =
    | { kind: "patch"; fields: Partial<Omit<Project, "id" | "createdAt">> }
    | { kind: "add"; project: Project }
    | { kind: "remove" };

// Changes made here since the last write of the projects, by project id.
const localEdits = new Map<string, LocalEdit>();

/**
 * Apply the changes made here and not written yet over a list read from storage. A project
 * that another tab removed stays removed, even when it changed here, and one that it created is
 * kept. A field emptied here is emptied over the stored one too.
 *
 * @param stored - Projects read from storage
 * @returns The projects to show
 */
function withLocalEdits(stored: Project[]): Project[] {
    if (localEdits.size === 0) return stored;
    const projects: Project[] = [];
    for (const project of stored) {
        const edit = localEdits.get(project.id);
        if (!edit) projects.push(project);
        else if (edit.kind === "add") projects.push(edit.project);
        else if (edit.kind === "patch") {
            const next = sanitizeProject({
                ...project,
                ...edit.fields,
                id: project.id,
                createdAt: project.createdAt,
            });
            if (next) projects.push(next);
        }
    }
    const known = new Set(stored.map((project) => project.id));
    for (const [id, edit] of localEdits) {
        if (edit.kind === "add" && !known.has(id)) projects.push(edit.project);
    }
    return projects;
}

/**
 * Load the projects from storage. The changes made here and not written yet are applied over
 * them: a project created or renamed here while another tab wrote its projects stays, and what
 * the other tab created or removed is kept. The queued write then stores both, and the other tab
 * reads them back. A list equal to the current one is left as it is, so nothing re-renders.
 */
export async function hydrateProjects(): Promise<void> {
    const stored = await loadJson<unknown>(STORAGE_KEYS.projects);
    const projects = withLocalEdits(sanitizeProjects(stored));
    if (JSON.stringify(projects) === JSON.stringify(projectsStore.getState().projects)) {
        return markHydrated();
    }
    projectsStore.setState({ projects, hydrated: true });
}

/**
 * Flag the projects as hydrated, without touching the list. Does nothing when the flag is already
 * set, so subscribers are not notified for nothing.
 */
function markHydrated(): void {
    if (!projectsStore.getState().hydrated) projectsStore.setState({ hydrated: true });
}

// Changes carried by the write in flight, dropped from the record once it reached storage.
let sent = new Map<string, LocalEdit>();

/**
 * Schedule the debounced write of the whole list of projects. The changes made here stay on
 * record until the write has reached storage, so a write that fails on a full storage keeps
 * them for the next read of another tab.
 */
function persistProjects(): void {
    scheduleJson(
        STORAGE_KEYS.projects,
        () => {
            sent = new Map(localEdits);
            return projectsStore.getState().projects;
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
 * Read a project from the store.
 *
 * @param id - Project id
 * @returns The project, or null when the id is unknown
 */
export function getProject(id: string): Project | null {
    return projectsStore.getState().projects.find((project) => project.id === id) ?? null;
}

/**
 * Create a project at the end of the list and persist it.
 *
 * @param input - Fields of the new project
 * @returns The new project, or null when the name is blank
 */
export function createProject(
    input: Partial<Omit<Project, "id" | "createdAt">> & { name: string },
): Project | null {
    const name = input.name.trim();
    if (name === "") return null;
    const project = sanitizeProject({
        ...input,
        id: newId(),
        name,
        createdAt: Date.now(),
    });
    if (!project) return null;
    localEdits.set(project.id, { kind: "add", project });
    projectsStore.setState((state) => ({ projects: [...state.projects, project] }));
    persistProjects();
    return project;
}

/**
 * Fields a change moved on a project, a field it emptied counting as undefined. A field the
 * change leaves alone is not listed, so it keeps following what another tab writes.
 *
 * @param before - Project before the change
 * @param after - Project after the change
 * @returns The fields whose value differs
 */
function changedFields(
    before: Project,
    after: Project,
): Partial<Omit<Project, "id" | "createdAt">> {
    const changed: Record<string, unknown> = {};
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    keys.delete("id");
    keys.delete("createdAt");
    for (const key of keys) {
        const was = before[key as keyof Project];
        const now = after[key as keyof Project];
        if (was !== now) changed[key] = now;
    }
    return changed;
}

/**
 * Patch a project in place and persist the list. The id and the creation date
 * never change, a blank name is ignored, and an empty prompt or default model
 * clears the field.
 *
 * @param id - Project id
 * @param patch - Fields to update
 */
export function updateProject(id: string, patch: Partial<Omit<Project, "id" | "createdAt">>): void {
    const current = getProject(id);
    if (!current) return;
    const { name, ...rest } = patch;
    const named = name !== undefined && name.trim() !== "";
    const next = sanitizeProject({
        ...current,
        ...rest,
        id: current.id,
        createdAt: current.createdAt,
        name: named ? name.trim() : current.name,
    });
    if (!next) return;
    const previous = localEdits.get(id);
    if (previous?.kind === "add") localEdits.set(id, { kind: "add", project: next });
    else {
        const changed = changedFields(current, next);
        if (Object.keys(changed).length > 0) {
            const fields = { ...(previous?.kind === "patch" && previous.fields), ...changed };
            localEdits.set(id, { kind: "patch", fields });
        }
    }
    projectsStore.setState((state) => ({
        projects: state.projects.map((project) => (project.id === id ? next : project)),
    }));
    persistProjects();
}

/**
 * Remove a project from the list and persist it. Its conversations keep their
 * project id, which then reads as loose.
 *
 * @param id - Project id
 */
export function removeProject(id: string): void {
    localEdits.set(id, { kind: "remove" });
    projectsStore.setState((state) => ({
        projects: state.projects.filter((project) => project.id !== id),
    }));
    persistProjects();
}
