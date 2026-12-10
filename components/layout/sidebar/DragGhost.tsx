"use client";

import { FolderInput, FolderOutput, FolderPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { createPortal } from "react-dom";

import type { ConversationDrag } from "@/hooks/ui/useConversationDrag";
import { displayName } from "@/lib/conversations/projects";
import { cn } from "@/lib/utils";
import type { Project } from "@/types/projects";

// Look of a drop target while the dragged conversation would land on it.
export const LIT_TARGET = "bg-primary/5 inset-ring-2 inset-ring-primary/40";

/**
 * Label that follows the pointer while a conversation of the sidebar is dragged: its title, and
 * under it what dropping it now would do. The title stands alone over a place where the drop
 * does nothing. Decorative, since only the mouse drags and the drop itself is announced.
 *
 * @param drag - The drag in progress
 * @param ghostRef - Ref the drag hook moves along with the pointer
 * @param projects - Projects by id, for the name of the target
 */
export function DragGhost({
    drag,
    ghostRef,
    projects,
}: {
    drag: ConversationDrag;
    ghostRef: (node: HTMLElement | null) => void;
    projects: Map<string, Project>;
}) {
    const t = useTranslations("sidebar");
    const { action } = drag;
    const target =
        action?.kind === "move" && action.projectId ? projects.get(action.projectId) : null;

    let line = null;
    if (action?.kind === "create") {
        line = (
            <>
                <FolderPlus className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{t("drag.create")}</span>
            </>
        );
    } else if (target) {
        line = (
            <>
                <FolderInput className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">
                    {t("drag.moveTo", { name: displayName(target, t("newProjectName")) })}
                </span>
            </>
        );
    } else if (action?.kind === "move") {
        line = (
            <>
                <FolderOutput className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{t("drag.takeOut")}</span>
            </>
        );
    }

    return createPortal(
        <div
            ref={ghostRef}
            aria-hidden="true"
            className="pointer-events-none fixed top-0 left-0 z-50 w-max max-w-64 rounded-lg border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-lg"
        >
            <div className="truncate font-medium">{drag.meta.title || t("untitled")}</div>
            {line && (
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    {line}
                </div>
            )}
        </div>,
        document.body,
    );
}

/**
 * Temporary place at the bottom of the list that takes a conversation out of its project,
 * shown while one is dragged and no "Other conversations" group is there to receive it.
 * Decorative like the ghost: the menu of the row offers the same move to the keyboard.
 *
 * @param lit - Whether the dragged conversation would land on it
 */
export function DropOutZone({ lit }: { lit: boolean }) {
    const t = useTranslations("sidebar");

    return (
        <div
            data-drop="loose"
            aria-hidden="true"
            className={cn(
                "mt-3 mb-1 flex items-center justify-center gap-1.5 rounded-lg border-[1.5px] border-dashed px-3 py-2.5 text-center text-xs",
                lit
                    ? "border-primary/60 bg-primary/5 text-foreground"
                    : "border-muted-foreground/45 text-muted-foreground",
            )}
        >
            <FolderOutput className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t("drag.dropOut")}</span>
        </div>
    );
}
