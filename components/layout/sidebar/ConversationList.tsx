"use client";

import { FolderPlus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { AddConversationsDialog } from "@/components/layout/sidebar/AddConversationsDialog";
import { ConversationItem } from "@/components/layout/sidebar/ConversationItem";
import { DeleteDialog } from "@/components/layout/sidebar/DeleteDialog";
import { DragGhost, DropOutZone, LIT_TARGET } from "@/components/layout/sidebar/DragGhost";
import { ProjectDialog, type ProjectSettings } from "@/components/layout/sidebar/ProjectDialog";
import { ProjectSection } from "@/components/layout/sidebar/ProjectSection";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useConversationList } from "@/hooks/chat/useConversations";
import { useProjects } from "@/hooks/chat/useProjects";
import { ConversationDragContext, useConversationDrag } from "@/hooks/ui/useConversationDrag";
import { useIsCompact } from "@/hooks/ui/useMediaQuery";
import { useStore } from "@/hooks/useStore";
import { deleteProjectById, moveConversationToProject } from "@/lib/actions";
import { startNewChatInProject } from "@/lib/chat/panes";
import type { DropAction } from "@/lib/conversations/drop";
import { displayName } from "@/lib/conversations/projects";
import { buildSections } from "@/lib/conversations/sidebar";
import { conversationsStore, getMeta } from "@/lib/stores/conversations";
import { getProject, updateProject } from "@/lib/stores/projects";
import { openNewProject, setMobileSidebarOpen, toggleProjectFold, uiStore } from "@/lib/stores/ui";
import { refocusSidebarItem } from "@/lib/ui/focus";
import { cn } from "@/lib/utils";
import type { ConversationMeta } from "@/types/chat";

// How long a conversation dropped on a project stays tinted, in milliseconds.
const LANDED_MS = 1200;

/**
 * The sidebar list when nothing is searched: the pinned conversations on top, one
 * collapsible section per project under a Projects heading whose button creates a new
 * one, then the conversations that belong to no project.
 * It owns the settings, deletion and "add conversations" dialogs of the projects. The "no
 * project yet" box waits until both the conversations and the projects are read from storage,
 * so a reload does not tell someone who has projects that they have none.
 *
 * In a wide window, a conversation dragged with the mouse drops onto a project, or onto
 * "Other conversations" to leave its project; a dashed place stands in for that group while
 * it is empty. Dropped on the Projects heading or on the "no project yet" box, it asks for the
 * name of a new project to move it into. A drop tints the row that landed and shows a toast
 * that can undo it. The pinned group is no target: a pinned conversation dropped on a project
 * stays pinned.
 *
 * @param onScope - Limit the search to a project; the menu entry is hidden without it
 */
export function ConversationList({ onScope }: { onScope?: (projectId: string) => void }) {
    const t = useTranslations("sidebar");
    const metas = useConversationList();
    const { projects, hydrated: projectsHydrated } = useProjects();
    const conversationsHydrated = useStore(conversationsStore, (state) => state.hydrated);
    const folded = useStore(uiStore, (state) => state.foldedProjects);
    const sidebarOpen = useStore(uiStore, (state) => state.sidebarOpen);
    const compact = useIsCompact();
    const tc = useTranslations("common");
    const [settingsId, setSettingsId] = useState<string | null>(null);
    const [deleteId, setDeleteId] = useState<string | null>(null);
    const [addId, setAddId] = useState<string | null>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const projectIds = useMemo(() => projects.map((project) => project.id), [projects]);
    const sections = useMemo(() => buildSections(metas, projectIds), [metas, projectIds]);
    const byId = useMemo(
        () => new Map(projects.map((project) => [project.id, project])),
        [projects],
    );
    const settingsProject = settingsId ? (byId.get(settingsId) ?? null) : null;
    const deleteProject = deleteId ? (byId.get(deleteId) ?? null) : null;
    const addProject = addId ? (byId.get(addId) ?? null) : null;
    const deleteCount = deleteId ? metas.filter((meta) => meta.projectId === deleteId).length : 0;
    const nothing = projects.length === 0 && metas.length === 0;
    const noProject =
        projects.length === 0 && metas.length > 0 && projectsHydrated && conversationsHydrated;

    const newChat = (projectId: string) => {
        startNewChatInProject(projectId);
        setMobileSidebarOpen(false);
    };

    const save = (settings: ProjectSettings) => {
        if (settingsId) updateProject(settingsId, settings);
    };

    // Toast of the last drop, sent away when the next drop shows its own
    const dropToast = useRef<string | number | null>(null);

    // A new object on every drop, so dropping the same conversation twice tints it again
    const [landed, setLanded] = useState<{ id: string } | null>(null);
    const landedId = landed?.id ?? null;

    // The tint is counted from its first paint, however long the move took to render
    useEffect(() => {
        if (!landed) return;
        const timer = window.setTimeout(() => setLanded(null), LANDED_MS);
        return () => window.clearTimeout(timer);
    }, [landed]);

    /**
     * Apply a drop: ask for the name of a new project around the conversation, or move it, tint
     * the row where it landed and say where it went, with a way back while it stays there. The
     * conversation is read again from the index, since another tab may have moved or deleted it
     * during the drag.
     */
    const drop = useCallback(
        (dragged: ConversationMeta, action: DropAction) => {
            const meta = getMeta(dragged.id);
            if (!meta) return;
            if (action.kind === "create") {
                openNewProject(meta.id);
                return;
            }
            const name = (id: string) => {
                const project = byId.get(id);
                return project ? displayName(project, t("newProjectName")) : "";
            };
            const before = meta.projectId && byId.has(meta.projectId) ? meta.projectId : null;
            if (before === action.projectId) return;
            moveConversationToProject(meta.id, action.projectId);
            setLanded({ id: meta.id });
            const message = action.projectId
                ? t("drag.moved", { name: name(action.projectId) })
                : t("drag.takenOut", { name: before ? name(before) : "" });

            // A later move, here or in another tab, wins over the undo; a project deleted since
            // the drop leaves the conversation without project
            const undo = () => {
                if ((getMeta(meta.id)?.projectId ?? null) !== action.projectId) return;
                moveConversationToProject(meta.id, before && getProject(before) ? before : null);
            };
            if (dropToast.current !== null) toast.dismiss(dropToast.current);
            dropToast.current = toast(message, { action: { label: tc("undo"), onClick: undo } });
        },
        [byId, t, tc],
    );

    const { drag, ghostRef, begin, cancel } = useConversationDrag({
        rootRef: listRef,
        enabled: sidebarOpen && !compact,
        projectIds,
        onDrop: drop,
    });
    const draggingId = drag?.meta.id ?? null;
    const dragApi = useMemo(() => ({ begin, draggingId, landedId }), [begin, draggingId, landedId]);

    // A conversation deleted mid-drag, here or in another tab, ends the drag
    useEffect(() => {
        if (draggingId && !metas.some((meta) => meta.id === draggingId)) cancel();
    }, [cancel, draggingId, metas]);

    const target = drag?.target ?? null;
    const looseLit = target?.kind === "loose";
    const newLit = target?.kind === "new";
    const outZone =
        drag !== null &&
        sections.loose.length === 0 &&
        Boolean(drag.meta.projectId && byId.has(drag.meta.projectId));

    /**
     * Give the focus back to the list after a dialog closed. A closed dialog may lose its opener
     * or be swapped for the next one, which drops the focus. Does nothing when the focus already
     * sits on an element.
     */
    const keepFocus = () => {
        window.setTimeout(() => {
            if (document.activeElement && document.activeElement !== document.body) return;
            listRef.current?.focus();
        }, 100);
    };

    /**
     * One titled group of rows. The group of the conversations without project takes a dragged
     * conversation out of its project.
     *
     * @param label - Title of the group
     * @param children - Its rows
     * @param loose - Whether it is the group of the conversations without project
     */
    const group = (label: string, children: ReactNode, loose = false) => (
        <section
            aria-label={label}
            data-drop={loose ? "loose" : undefined}
            className="pt-3 first:pt-1"
        >
            <div className={cn("rounded-xl", loose && looseLit && LIT_TARGET)}>
                <h3 className="px-2 pb-1.5 text-xs font-medium text-muted-foreground">{label}</h3>
                <div className="space-y-0.5">{children}</div>
            </div>
        </section>
    );

    return (
        <ConversationDragContext.Provider value={dragApi}>
            <div ref={listRef} tabIndex={-1} data-drag-root="" className="outline-none">
                {nothing && (
                    <p className="px-2 py-4 text-sm text-muted-foreground">
                        {t("noConversations")}
                    </p>
                )}
                {noProject && (
                    <div
                        data-drop="new"
                        className={cn(
                            "mb-1 space-y-2 rounded-lg border border-dashed p-3",
                            newLit && "border-primary/60 bg-primary/5",
                        )}
                    >
                        <p className="text-xs text-muted-foreground">{t("noProjects")}</p>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openNewProject()}
                        >
                            <Plus aria-hidden="true" />
                            {t("createProject")}
                        </Button>
                    </div>
                )}
                {sections.pinned.length > 0 &&
                    group(
                        t("pinned"),
                        sections.pinned.map((meta) => (
                            <ConversationItem
                                key={meta.id}
                                meta={meta}
                                project={meta.projectId ? byId.get(meta.projectId) : undefined}
                            />
                        )),
                    )}
                {projects.length > 0 && (
                    <section aria-label={t("projects")} className="pt-3 first:pt-1">
                        <div
                            data-drop="new"
                            className={cn(
                                "-mt-1 -mb-0.5 flex items-center justify-between rounded-lg pr-1 pb-0.5",
                                newLit && LIT_TARGET,
                            )}
                        >
                            <h3 className="px-2 text-xs font-medium text-muted-foreground">
                                {t("projects")}
                            </h3>
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        aria-label={t("newProject.title")}
                                        className={cn(
                                            "text-muted-foreground pointer-coarse:size-9",
                                            newLit && "text-primary",
                                        )}
                                        onClick={() => openNewProject()}
                                    >
                                        <FolderPlus className="size-3.5" aria-hidden="true" />
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent>{t("newProject.title")}</TooltipContent>
                            </Tooltip>
                        </div>
                        <div>
                            {sections.projects.map((section) => {
                                const project = byId.get(section.projectId);
                                if (!project) return null;
                                return (
                                    <ProjectSection
                                        key={project.id}
                                        project={project}
                                        section={section}
                                        collapsed={folded.includes(project.id)}
                                        lit={
                                            target?.kind === "project" &&
                                            target.projectId === project.id
                                        }
                                        onToggle={() => toggleProjectFold(project.id)}
                                        onNewChat={() => newChat(project.id)}
                                        onAdd={() => setAddId(project.id)}
                                        onSearch={onScope ? () => onScope(project.id) : undefined}
                                        onSettings={() => setSettingsId(project.id)}
                                        onRename={(name) => updateProject(project.id, { name })}
                                        onDelete={() => setDeleteId(project.id)}
                                    />
                                );
                            })}
                        </div>
                    </section>
                )}
                {sections.loose.length > 0 &&
                    group(
                        projects.length > 0 ? t("otherSection") : t("recent"),
                        sections.loose.map((meta) => (
                            <ConversationItem key={meta.id} meta={meta} />
                        )),
                        true,
                    )}
                {outZone && <DropOutZone lit={looseLit} />}
            </div>
            {drag && <DragGhost drag={drag} ghostRef={ghostRef} projects={byId} />}
            <ProjectDialog
                project={settingsProject}
                onSave={save}
                onDelete={() => {
                    setDeleteId(settingsId);
                    setSettingsId(null);
                }}
                onClose={() => {
                    setSettingsId(null);
                    keepFocus();
                }}
            />
            {addProject && (
                <AddConversationsDialog
                    project={addProject}
                    metas={metas}
                    projects={byId}
                    onClose={() => {
                        setAddId(null);
                        refocusSidebarItem({ projectId: addProject.id });
                    }}
                />
            )}
            <DeleteDialog
                project={deleteProject}
                count={deleteCount}
                onConfirm={(conversations) => {
                    if (deleteId) void deleteProjectById(deleteId, conversations);
                }}
                onClose={() => {
                    setDeleteId(null);
                    keepFocus();
                }}
            />
        </ConversationDragContext.Provider>
    );
}
