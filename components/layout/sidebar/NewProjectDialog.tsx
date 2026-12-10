"use client";

import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmHint, confirmProps } from "@/components/ui/confirm";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useProjects } from "@/hooks/chat/useProjects";
import { useStore } from "@/hooks/useStore";
import { createProjectAndMove } from "@/lib/actions";
import { freeProjectName, isProjectNameTaken } from "@/lib/conversations/projects";
import { conversationsStore } from "@/lib/stores/conversations";
import { closeNewProject, focusComposer, type NewProjectRequest, uiStore } from "@/lib/stores/ui";
import { focusSidebarItem } from "@/lib/ui/focus";
import type { Project } from "@/types/projects";

/**
 * Dialog that asks for the name of a new project before creating it. The sidebar, the move
 * picker and the command palette all open it through the UI store, so it is mounted once
 * beside them. Nothing is created until the name is confirmed.
 */
export function NewProjectDialog() {
    const request = useStore(uiStore, (state) => state.newProject);
    return (
        <Dialog
            open={request !== null}
            onOpenChange={(open) => {
                if (!open) closeNewProject();
            }}
        >
            {/* Mounted only while open, so each opening starts from a free name */}
            {request && <NewProjectForm key={request.moveId ?? ""} request={request} />}
        </Dialog>
    );
}

/**
 * Field and buttons of the new project dialog. The name starts as a free default, selected so
 * that typing replaces it. A name another project already carries is pointed out, not refused.
 * Once the project is created, the focus goes to it in the sidebar, or to the conversation that
 * moved into it; when the sidebar is hidden, a toast confirms the creation and the focus goes
 * back to the composer. Cancelling gives the focus back to what opened the dialog, else to the
 * conversation it was about, else to the composer.
 *
 * @param request - What the dialog was opened for
 */
function NewProjectForm({ request }: { request: NewProjectRequest }) {
    const t = useTranslations("sidebar");
    const tc = useTranslations("common");
    const uid = useId();
    const { projects, hydrated } = useProjects();
    const title = useStore(conversationsStore, (state) =>
        request.moveId ? (state.index.find((meta) => meta.id === request.moveId)?.title ?? "") : "",
    );
    const [name, setName] = useState(() =>
        freeProjectName(projects, t("newProjectName"), (count) =>
            t("newProjectNumbered", { count }),
        ),
    );
    const created = useRef<Project | null>(null);

    // Radix gives the focus back to a dialog trigger only, and this dialog has none
    const [opener] = useState(() => document.activeElement);
    const blank = name.trim() === "";
    const taken = isProjectNameTaken(projects, name);

    const create = () => {
        if (created.current || blank) return;
        const project = createProjectAndMove(name, request.moveId);
        if (!project) return;
        created.current = project;
        closeNewProject();
    };

    const placeFocus = (event: Event) => {
        event.preventDefault();
        const project = created.current;
        if (project) {
            if (focusSidebarItem({ conversationId: request.moveId, projectId: project.id })) {
                return;
            }
            toast(t("newProject.created", { name: project.name }));
            focusComposer();
            return;
        }
        if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) {
            opener.focus();
            if (document.activeElement === opener) return;
        }

        // A menu or the palette that opened the dialog is gone by now
        if (request.moveId && focusSidebarItem({ conversationId: request.moveId })) return;
        focusComposer();
    };

    return (
        <DialogContent onCloseAutoFocus={placeFocus}>
            {/* Contents display keeps the dialog layout; the form lets Enter create from the name */}
            <form
                className="contents"
                onSubmit={(event) => {
                    event.preventDefault();
                    create();
                }}
            >
                <DialogHeader>
                    <DialogTitle>{t("newProject.title")}</DialogTitle>
                    <DialogDescription>
                        {request.moveId
                            ? t("newProject.descriptionMove", { title: title || t("untitled") })
                            : t("newProject.description")}
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-1.5">
                    <Label htmlFor={`${uid}-name`}>{t("newProject.name")}</Label>
                    <Input
                        id={`${uid}-name`}
                        value={name}
                        placeholder={t("newProject.placeholder")}
                        autoComplete="off"
                        aria-describedby={`${uid}-note`}
                        onChange={(event) => setName(event.target.value)}
                    />
                    {/* The line stays reserved, so the dialog does not jump while typing */}
                    <p
                        id={`${uid}-note`}
                        aria-live="polite"
                        className="min-h-4 text-xs text-muted-foreground"
                    >
                        {taken ? t("newProject.duplicate") : null}
                    </p>
                </div>
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={closeNewProject}>
                        {tc("cancel")}
                    </Button>
                    <Button type="submit" disabled={blank || !hydrated} {...confirmProps}>
                        {request.moveId ? t("newProject.createAndMove") : t("newProject.create")}
                        <ConfirmHint />
                    </Button>
                </DialogFooter>
            </form>
        </DialogContent>
    );
}
