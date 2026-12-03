"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { ComposerShell } from "@/components/chat/composer/ComposerShell";
import { ChunkingControl } from "@/components/chat/composer/context/ChunkingControl";
import { ComposerReply } from "@/components/chat/composer/context/ComposerReply";
import { ModelUnavailable } from "@/components/chat/composer/context/ModelUnavailable";
import { ProjectInstructionsDialog } from "@/components/chat/composer/context/ProjectInstructionsDialog";
import { SystemMessageChip } from "@/components/chat/composer/context/SystemMessageChip";
import { ToolsOffNotice } from "@/components/chat/composer/tools/ToolsOffNotice";
import { ToolsToggle } from "@/components/chat/composer/tools/ToolsToggle";
import { ComposerModelSelector, PaneModelSelector } from "@/components/common/model/ModelSelector";
import {
    useActivePathIds,
    useChatBusy,
    usePendingReply,
    useUserHistory,
} from "@/hooks/chat/useActiveChat";
import { useAutoDisable, useModelAvailability, useReasonText } from "@/hooks/chat/useAvailability";
import { useChatProject } from "@/hooks/chat/useChatProject";
import { useResolvedModel } from "@/hooks/chat/useResolvedModel";
import { useSuggestions } from "@/hooks/chat/useSuggestions";
import { useRotatingPlaceholder } from "@/hooks/ui/useRotatingPlaceholder";
import { useStore } from "@/hooks/useStore";
import { isMixedContent } from "@/lib/api/target";
import { isEntryInactive } from "@/lib/chat/availability";
import { useChatInstance } from "@/lib/chat/context";
import { resolveModalityGate } from "@/lib/chat/modalities";
import { projectInstructions } from "@/lib/conversations/projects";
import { settingsStore } from "@/lib/stores/settings";
import { setSystemPromptOpen, uiStore } from "@/lib/stores/ui";
import { suggestionsPlacement } from "@/lib/ui/suggestions";
import { cn } from "@/lib/utils";
import { CHAT_WIDTH_CLASS } from "@/types/settings";

/**
 * Message input for one conversation. Resolves the model from the active chat
 * instance, so it shows the global model selector for the single chat and the
 * pane selector inside a compare pane, while delegating the input mechanics
 * to the shared ComposerShell. A model that cannot answer is greyed and blocked
 * with its reason, and is never swapped for another one. When the conversation
 * belongs to a project that has instructions, the attachment menu gets an entry that
 * opens them in a read-only dialog.
 *
 * @param home - Whether the composer is rendered on the home page, where the full
 *        app keeps a narrower centred composer under its welcome heading. A widget
 *        has no such screen -- an embed with no conversation open is just the
 *        widget at rest -- so there it follows the chat width like everything else.
 * @param suggestionsAbove - Whether the field is docked at the bottom edge of an embed, so the host
 *        suggestions sit above it and nothing is ever below it
 * @param withIntro - Whether the welcome heading of the embed shares the frame, so the host
 *        suggestions are dropped sooner
 */
export function Composer({
    home = false,
    suggestionsAbove = false,
    withIntro = false,
}: {
    home?: boolean;
    suggestionsAbove?: boolean;
    withIntro?: boolean;
}) {
    const t = useTranslations("composer");
    const th = useTranslations("header");
    const tc = useTranslations("common");
    const chat = useChatInstance();
    const busy = useChatBusy();
    const history = useUserHistory();
    const pendingReply = usePendingReply();
    const chatWidth = useStore(settingsStore, (state) => state.settings.display.chatWidth);
    const focusNonce = useStore(uiStore, (state) => state.composerFocusNonce);
    const { entry, upstream, props, resolveFailed } = useResolvedModel();
    const project = useChatProject();
    const [instructionsOpen, setInstructionsOpen] = useState(false);
    const projectPrompt = projectInstructions(project);
    const hasInstructions = !!projectPrompt?.trim();

    const availability = useModelAvailability();
    const autoDisable = useAutoDisable();
    const reasonText = useReasonText();
    const blocked =
        availability.state === "unavailable" && isEntryInactive(availability, autoDisable)
            ? availability
            : null;

    const { visionBlocked, audioBlocked } = resolveModalityGate(entry, props);

    const single = chat.controlsGlobalModel;
    const empty = useActivePathIds().length === 0;
    const embed = useStore(uiStore, (state) => state.embed);
    const hostPlaceholder = useStore(uiStore, (state) => state.embedPlaceholder);
    const hosted = embed && empty && hostPlaceholder !== "";
    const rolling = useRotatingPlaceholder(single && empty && !busy && !hosted);
    const suggestions = useSuggestions((single || embed) && empty && !busy);
    const modelLocked = useStore(uiStore, (state) => state.embedModelLock);

    const hasModel = upstream !== null;
    const disabledReason = !entry
        ? t("disabledNoModel")
        : !hasModel
          ? resolveFailed
              ? isMixedContent(entry.baseUrl)
                  ? th("modelMixedContent")
                  : th("modelUnavailable")
              : tc("loading")
          : blocked
            ? reasonText(blocked)
            : null;

    return (
        <div className="px-4 pb-4">
            <ComposerShell
                carryDraft
                wrapperClassName={cn(
                    "mx-auto",
                    CHAT_WIDTH_CLASS[home && !embed ? "medium" : chatWidth],
                )}
                autoFocus={single}
                typeToFocus={single || embed}
                focusKey={single ? (upstream ?? undefined) : undefined}
                focusSignal={focusNonce}
                history={history}
                placeholder={hosted ? hostPlaceholder : undefined}
                rollingPlaceholder={rolling}
                suggestions={suggestions}
                suggestionsPlacement={suggestionsPlacement(embed, suggestionsAbove)}
                suggestionsWithIntro={withIntro}
                reply={<ComposerReply quote={pendingReply} />}
                replyKey={pendingReply}
                onSubmit={(text, attachments) => void chat.sendMessage(text, attachments)}
                onStop={chat.stopGeneration}
                busy={busy}
                ready={hasModel && !blocked}
                disabledReason={disabledReason}
                visionBlocked={Boolean(visionBlocked)}
                audioBlocked={Boolean(audioBlocked)}
                onSystemMessage={
                    chat.controlsGlobalModel ? () => setSystemPromptOpen(true) : undefined
                }
                onProjectInstructions={
                    hasInstructions ? () => setInstructionsOpen(true) : undefined
                }
                notice={blocked ? <ModelUnavailable availability={blocked} /> : null}
                banner={
                    <>
                        <ToolsOffNotice />
                        {chat.controlsGlobalModel && <SystemMessageChip />}
                    </>
                }
                rightControls={
                    <>
                        <ToolsToggle />
                        <ChunkingControl />
                        {!modelLocked &&
                            (single ? (
                                <ComposerModelSelector />
                            ) : (
                                <PaneModelSelector align="end" />
                            ))}
                    </>
                }
            />
            {hasInstructions && (
                <ProjectInstructionsDialog
                    open={instructionsOpen}
                    onOpenChange={setInstructionsOpen}
                    instructions={projectPrompt ?? ""}
                />
            )}
        </div>
    );
}
