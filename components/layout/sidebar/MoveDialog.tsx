"use client";

import { FolderPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import {
    CommandDialog,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
    CommandSeparator,
} from "@/components/ui/command";
import { displayName, isProjectNameTaken } from "@/lib/conversations/projects";
import type { Project } from "@/types/projects";

/**
 * Filter of the picker: the item values are ids, so only the keywords (the names
 * shown) are searched.
 *
 * @param _value - Item value, ignored
 * @param search - Text typed in the search field
 * @param keywords - Names the item can be found by
 * @returns 1 when a keyword contains the search, else 0
 */
function matchNames(_value: string, search: string, keywords: string[] = []): number {
    const needle = search.trim().toLowerCase();
    return keywords.some((word) => word.toLowerCase().includes(needle)) ? 1 : 0;
}

/**
 * Picker that moves a conversation into a project, out of every project, or into a
 * project created on the spot. Wide-window surface of the "Move to a project" entry: a
 * command dialog with the search field on top; the compact menu (touch devices and narrow
 * windows) drills into a list instead. Choosing an entry runs its callback, then closes the
 * dialog. The last row stays whatever the search: with an empty field it asks for the name
 * of a new project, with a name no project carries it creates that project at once, and it
 * is hidden when the name typed is the one of a project listed above.
 *
 * @param open - Whether the dialog is shown
 * @param conversationTitle - Title of the conversation being moved, for the description
 * @param projects - Projects to choose from, in creation order
 * @param currentId - Project the conversation is in, if any
 * @param onPick - Move to the chosen project, or out of every project when undefined
 * @param onCreate - Ask for the name of a new project that receives the conversation
 * @param onCreateNamed - Create a project with the name typed and move the conversation into it
 * @param onClose - Called when the dialog is dismissed or an entry was chosen
 */
export function MoveDialog({
    open,
    conversationTitle,
    projects,
    currentId,
    onPick,
    onCreate,
    onCreateNamed,
    onClose,
}: {
    open: boolean;
    conversationTitle: string;
    projects: Project[];
    currentId: string | undefined;
    onPick: (projectId: string | undefined) => void;
    onCreate: () => void;
    onCreateNamed: (name: string) => void;
    onClose: () => void;
}) {
    const t = useTranslations("sidebar.move");
    const ts = useTranslations("sidebar");
    const [search, setSearch] = useState("");
    const typed = search.trim();
    const taken = isProjectNameTaken(projects, typed);

    return (
        <CommandDialog
            open={open}
            onOpenChange={(next) => {
                if (!next) onClose();
            }}
            title={t("title")}
            description={t("description", { title: conversationTitle })}
            filter={matchNames}
        >
            <CommandInput placeholder={t("search")} value={search} onValueChange={setSearch} />
            <CommandList>
                <CommandEmpty>{t("empty")}</CommandEmpty>
                <CommandGroup heading={t("heading")}>
                    <CommandItem
                        value="move:none"
                        keywords={[t("none")]}
                        data-checked={!currentId}
                        onSelect={() => {
                            onPick(undefined);
                            onClose();
                        }}
                    >
                        {t("none")}
                    </CommandItem>
                    {projects.map((project) => {
                        const label = displayName(project, ts("newProjectName"));
                        return (
                            <CommandItem
                                key={project.id}
                                value={`project:${project.id}`}
                                keywords={[label]}
                                data-checked={currentId === project.id}
                                onSelect={() => {
                                    onPick(project.id);
                                    onClose();
                                }}
                            >
                                <span className="truncate">{label}</span>
                            </CommandItem>
                        );
                    })}
                </CommandGroup>
                {!taken && (
                    <>
                        <CommandSeparator alwaysRender />
                        <CommandGroup forceMount>
                            <CommandItem
                                forceMount
                                value="move:create"
                                onSelect={() => {
                                    if (typed) onCreateNamed(typed);
                                    else onCreate();
                                    onClose();
                                }}
                            >
                                <FolderPlus aria-hidden="true" />
                                <span className="truncate">
                                    {typed ? t("createNamed", { name: typed }) : t("create")}
                                </span>
                            </CommandItem>
                        </CommandGroup>
                    </>
                )}
            </CommandList>
        </CommandDialog>
    );
}
