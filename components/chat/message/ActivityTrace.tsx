"use client";

import { ChevronDown, ListChecks, Search, Wrench } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";

import { ToolCallCard } from "@/components/chat/message/ToolCallCard";
import { MarkdownRenderer } from "@/components/markdown/MarkdownRenderer";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useFreshIds } from "@/hooks/ui/useFreshIds";
import { useLocalizedText } from "@/hooks/ui/useLocalizedText";
import { useStore } from "@/hooks/useStore";
import { settingsStore } from "@/lib/stores/settings";
import { isLinkableUrl } from "@/lib/url";
import { cn } from "@/lib/utils";
import type { ActivityStep, Citation } from "@/types/chat";

/**
 * Compact list of the citations of one step: a numbered title linking to its
 * page (plain text when the citation carries no usable url), with the score
 * aligned to the right when the backend reported one.
 *
 * @param citations - Citations of one activity step
 */
function CitationList({ citations }: { citations: Citation[] }) {
    return (
        <ol className="space-y-1">
            {citations.map((citation, i) => (
                <li key={`${citation.id}-${i}`} className="flex items-baseline gap-2">
                    <span className="tabular-nums text-muted-foreground/60">{i + 1}.</span>
                    {citation.url && isLinkableUrl(citation.url) ? (
                        <a
                            href={citation.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="truncate text-foreground/80 hover:text-foreground hover:underline"
                        >
                            {citation.title}
                        </a>
                    ) : (
                        <span className="truncate text-foreground/80">{citation.title}</span>
                    )}
                    {citation.score !== undefined && (
                        <span className="ml-auto shrink-0 tabular-nums text-muted-foreground/60">
                            {citation.score.toFixed(2)}
                        </span>
                    )}
                </li>
            ))}
        </ol>
    );
}

/**
 * Citations of one step as a nested, collapsed-by-default block. A step can list
 * dozens of candidates, so they stay folded behind the step label.
 *
 * @param label - Step label, usually including a count
 * @param citations - Citations of that step
 */
function CitationStage({ label, citations }: { label: string; citations: Citation[] }) {
    const [open, setOpen] = useState(false);

    return (
        <Collapsible open={open} onOpenChange={setOpen}>
            <CollapsibleTrigger className="flex w-full items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
                <ChevronDown
                    className={cn("size-3 transition-transform duration-200", open && "rotate-180")}
                    aria-hidden="true"
                />
                <span>{label}</span>
            </CollapsibleTrigger>
            <CollapsibleContent>
                <div className="mt-1 pl-4 text-xs">
                    <CitationList citations={citations} />
                </div>
            </CollapsibleContent>
        </Collapsible>
    );
}

// Time a step added to the trace counts as new, a little more than its entrance takes.
const FRESH_MS = 400;

interface ActivityTraceProps {
    steps: ActivityStep[] | undefined;
    isStreaming: boolean;
    renderExtra?: (step: ActivityStep) => ReactNode;
    forceOpen?: boolean;
}

/**
 * Collapsible trace shown above the answer: what the backend did before or while
 * answering, step by step (the queries it ran, the documents each step found).
 * Auto-opened while the answer streams, then collapsed; the final sources are
 * recapped below the answer by the Sources block.
 *
 * Tool calls show as cards, with the text the model wrote before them. A call
 * waiting for approval keeps the trace open.
 *
 * @param steps - Activity steps accumulated so far
 * @param isStreaming - Whether the generation is still streaming
 * @param renderExtra - Content added under a step, such as an approval prompt
 * @param forceOpen - Keep the trace open, for a search hit inside it
 */
export function ActivityTrace({
    steps,
    isStreaming,
    renderExtra,
    forceOpen = false,
}: ActivityTraceProps) {
    const t = useTranslations("chat");
    const localize = useLocalizedText();
    const expandDefault = useStore(
        settingsStore,
        (state) => state.settings.display.expandSearchByDefault,
    );
    const [manualOpen, setManualOpen] = useState<boolean | null>(null);
    const [prevStreaming, setPrevStreaming] = useState(isStreaming);
    const [prevExpandDefault, setPrevExpandDefault] = useState(expandDefault);
    if (prevStreaming !== isStreaming || prevExpandDefault !== expandDefault) {
        setPrevStreaming(isStreaming);
        setPrevExpandDefault(expandDefault);
        setManualOpen(null);
    }

    const fresh = useFreshIds(
        (steps ?? []).map((step) => step.id),
        FRESH_MS,
    );

    const waiting = steps?.some((step) => step.status === "pending") ?? false;
    const open = forceOpen || waiting || (manualOpen ?? (isStreaming || expandDefault));

    if (!steps || steps.length === 0) return null;

    const searching = steps.some((step) => step.kind === "search");
    const tools = steps.filter((step) => step.kind === "tool").length;
    const onlyTools = tools === steps.length;
    const Icon = onlyTools ? Wrench : searching ? Search : ListChecks;
    const title = onlyTools
        ? t("toolCalls", { count: tools })
        : searching
          ? isStreaming
              ? t("searching")
              : t("search")
          : isStreaming
            ? t("activityRunning")
            : t("activity");

    return (
        <Collapsible open={open} onOpenChange={setManualOpen} className="mb-2">
            <CollapsibleTrigger className="flex items-center gap-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground">
                <Icon
                    className={cn("size-3.5", isStreaming && "animate-pulse text-primary")}
                    aria-hidden="true"
                />
                <span className={cn(isStreaming && "animate-pulse")}>{title}</span>
                <ChevronDown
                    className={cn(
                        "size-3.5 transition-transform duration-200",
                        open && "rotate-180",
                    )}
                    aria-hidden="true"
                />
            </CollapsibleTrigger>
            <CollapsibleContent>
                <div className="mt-2 space-y-2 border-l-2 border-border pl-3 text-sm text-muted-foreground">
                    {steps.map((step) => (
                        <div
                            key={step.id}
                            className={cn(
                                fresh.has(step.id) &&
                                    "animate-preview-in motion-reduce:animate-none",
                            )}
                        >
                            {step.kind === "tool" ? (
                                <div className="space-y-1.5">
                                    {step.text && (
                                        <MarkdownRenderer content={step.text} untrusted />
                                    )}
                                    <ToolCallCard step={step}>{renderExtra?.(step)}</ToolCallCard>
                                </div>
                            ) : null}
                            {step.items && step.items.length > 0 && (
                                <>
                                    <p className="mb-1 text-xs font-medium text-foreground/70">
                                        {localize(step.label)}
                                    </p>
                                    <ul className="list-disc space-y-0.5 pl-4 marker:text-muted-foreground/60">
                                        {step.items.map((item, i) => (
                                            <li key={i}>{item}</li>
                                        ))}
                                    </ul>
                                </>
                            )}
                            {step.citations && step.citations.length > 0 && (
                                <CitationStage
                                    label={localize(step.label)}
                                    citations={step.citations}
                                />
                            )}
                        </div>
                    ))}
                </div>
            </CollapsibleContent>
        </Collapsible>
    );
}
