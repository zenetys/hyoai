"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { type KeyboardEvent, useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
    CommandDialog,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
} from "@/components/ui/command";
import { ConfirmHint, confirmOnKey, confirmProps } from "@/components/ui/confirm";
import { DialogFooter } from "@/components/ui/dialog";
import { moveConversationsToProject, moveConversationToProject } from "@/lib/actions";
import { displayName } from "@/lib/conversations/projects";
import { getMeta } from "@/lib/stores/conversations";
import { getProject } from "@/lib/stores/projects";
import { matchesText } from "@/lib/ui/match";
import { cn } from "@/lib/utils";
import type { ConversationMeta } from "@/types/chat";
import type { Project } from "@/types/projects";

/**
 * Picker that puts several conversations into a project at once: every conversation outside the
 * project, those without a project first, then those of other projects with the name of their
 * project, each group from the most recent. Enter or a click checks a row, Ctrl+Enter or the
 * main button adds the checked ones, and a toast says how many moved, with an Undo that puts
 * them back where they were. The search matches the titles and the names of the projects.
 * Mounted only while open, so each opening starts with nothing checked; a checked conversation
 * that leaves the list meanwhile, moved here or deleted in another tab, is no longer counted. On
 * a wide screen the list gives way first when the window is short, so the buttons stay in sight.
 *
 * @param project - Project that receives the conversations
 * @param metas - Every conversation of the index
 * @param projects - Known projects by id, to name the project of a row
 * @param onClose - Called when the dialog is dismissed or the conversations were added
 */
export function AddConversationsDialog({
    project,
    metas,
    projects,
    onClose,
}: {
    project: Project;
    metas: ConversationMeta[];
    projects: Map<string, Project>;
    onClose: () => void;
}) {
    const t = useTranslations("sidebar");
    const tc = useTranslations("common");
    const [search, setSearch] = useState("");
    const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
    const name = displayName(project, t("newProjectName"));
    const projectName = (id: string) => {
        const other = projects.get(id);
        return other ? displayName(other, t("newProjectName")) : "";
    };

    // A conversation whose project is gone counts as one without project; a pin changes no place
    const { loose, elsewhere } = useMemo(() => {
        const loose: ConversationMeta[] = [];
        const elsewhere: ConversationMeta[] = [];
        const recent = [...metas].sort((a, b) => b.lastModified - a.lastModified);
        for (const meta of recent) {
            if (meta.projectId === project.id) continue;
            if (meta.projectId && projects.has(meta.projectId)) elsewhere.push(meta);
            else loose.push(meta);
        }
        return { loose, elsewhere };
    }, [metas, project.id, projects]);
    const none = loose.length === 0 && elsewhere.length === 0;
    const pickedMetas = [...loose, ...elsewhere].filter((meta) => checked.has(meta.id));
    const picked = pickedMetas.map((meta) => meta.id);

    const needle = search.trim();
    const shown = (meta: ConversationMeta) => {
        if (matchesText(meta.title || t("untitled"), needle)) return true;
        return Boolean(meta.projectId) && matchesText(projectName(meta.projectId ?? ""), needle);
    };

    const toggle = (id: string) => {
        setChecked((previous) => {
            const next = new Set(previous);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const add = () => {
        // Where each checked conversation was; one whose project is gone was without project
        const before = pickedMetas.map((meta) => ({
            id: meta.id,
            from: meta.projectId && projects.has(meta.projectId) ? meta.projectId : null,
        }));
        const count = moveConversationsToProject(picked, project.id);
        if (count > 0) {
            // A later move, here or in another tab, wins over the undo; a project deleted since
            // the add leaves its conversations without project
            const undo = () => {
                for (const { id, from } of before) {
                    if (getMeta(id)?.projectId !== project.id) continue;
                    moveConversationToProject(id, from && getProject(from) ? from : null);
                }
            };
            toast(t("add.done", { count, name }), { action: { label: tc("undo"), onClick: undo } });
        }
        onClose();
    };

    /**
     * Keys of the list: Ctrl/Cmd+Enter adds the checked conversations, and never checks the
     * highlighted row, even while the button is disabled.
     *
     * @param event - Key pressed in the dialog
     */
    const keys = (event: KeyboardEvent<HTMLDivElement>) => {
        confirmOnKey(event);
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) event.preventDefault();
    };

    /**
     * Keys of the buttons: a plain Enter presses the button and goes no further, since the list
     * around would take it to check the highlighted row.
     *
     * @param event - Key pressed on a button
     */
    const buttonKeys = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) event.stopPropagation();
    };

    /**
     * One row: a check box drawn for the eye, the title, and the project it is in, if any. The
     * state is spoken through a hidden word, since the row is an option of a list box.
     *
     * @param meta - Conversation of the row
     */
    const row = (meta: ConversationMeta) => {
        const on = checked.has(meta.id);
        return (
            <CommandItem
                key={meta.id}
                value={meta.id}
                className="[&>svg:last-child]:hidden"
                onSelect={() => toggle(meta.id)}
            >
                <span
                    aria-hidden="true"
                    className={cn(
                        "grid size-4 shrink-0 place-content-center rounded-[4px] border border-input shadow-xs transition-colors",
                        on && "border-primary bg-primary text-primary-foreground",
                    )}
                >
                    {on && <Check className="size-3" />}
                </span>
                <span className="truncate">{meta.title || t("untitled")}</span>
                {meta.projectId && projects.has(meta.projectId) && (
                    <span className="ml-auto max-w-32 shrink-0 truncate pl-3 text-xs text-muted-foreground">
                        {projectName(meta.projectId)}
                    </span>
                )}
                {on && <span className="sr-only">, {t("add.checked")}</span>}
            </CommandItem>
        );
    };

    const looseShown = loose.filter(shown);
    const elsewhereShown = elsewhere.filter(shown);

    return (
        <CommandDialog
            open
            onOpenChange={(next) => {
                if (!next) onClose();
            }}
            title={t("add.title", { name })}
            description={t("add.description")}
            showHeader
            shouldFilter={false}
            className="md:flex md:max-h-[calc(66dvh-1rem)] md:flex-col"
            commandProps={{ onKeyDown: keys }}
        >
            <CommandInput placeholder={t("add.search")} value={search} onValueChange={setSearch} />
            <CommandList className="max-md:max-h-none max-md:min-h-0 max-md:flex-1">
                <CommandEmpty>{none ? t("add.none") : t("add.empty")}</CommandEmpty>
                {looseShown.length > 0 && (
                    <CommandGroup heading={t("add.loose")}>{looseShown.map(row)}</CommandGroup>
                )}
                {elsewhereShown.length > 0 && (
                    <CommandGroup heading={t("add.elsewhere")}>
                        {elsewhereShown.map(row)}
                    </CommandGroup>
                )}
            </CommandList>
            <DialogFooter className="-mx-1 mt-1 -mb-1" onKeyDown={buttonKeys}>
                <Button type="button" variant="outline" onClick={onClose}>
                    {tc("cancel")}
                </Button>
                <Button
                    type="button"
                    disabled={picked.length === 0}
                    onClick={add}
                    {...confirmProps}
                >
                    {t("add.submit", { count: picked.length })}
                    <ConfirmHint />
                </Button>
            </DialogFooter>
        </CommandDialog>
    );
}
