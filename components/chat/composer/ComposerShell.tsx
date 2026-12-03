"use client";

import { ArrowUp, Square } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { AttachmentMenu } from "@/components/chat/composer/attachments/AttachmentMenu";
import { ComposerAttachments } from "@/components/chat/composer/attachments/ComposerAttachments";
import { RollingPlaceholder } from "@/components/chat/composer/suggestions/RollingPlaceholder";
import { Suggestions } from "@/components/chat/composer/suggestions/Suggestions";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAttachments } from "@/hooks/chat/useAttachments";
import { useCompactFit } from "@/hooks/chat/useCompactFit";
import { useFlip } from "@/hooks/ui/useFlip";
import { useIsNarrow } from "@/hooks/ui/useMediaQuery";
import { useTypeToFocus } from "@/hooks/ui/useTypeToFocus";
import { useStore } from "@/hooks/useStore";
import { clearDraft, type ComposerDraft, peekDraft, registerDraftSource } from "@/lib/chat/handoff";
import { settingsStore } from "@/lib/stores/settings";
import type { SuggestionsPlacement } from "@/lib/ui/suggestions";
import { cn } from "@/lib/utils";
import type { Attachment, MessageQuote } from "@/types/chat";
import type { Suggestion, SuggestionEntry } from "@/types/server";

interface ComposerShellProps {
    onSubmit: (text: string, attachments: Attachment[]) => void;
    onStop?: () => void;
    busy: boolean;
    ready: boolean;
    disabledReason?: string | null;
    visionBlocked?: boolean;
    audioBlocked?: boolean;
    onSystemMessage?: () => void;
    onProjectInstructions?: () => void;
    banner?: React.ReactNode;
    notice?: React.ReactNode;
    reply?: React.ReactNode;
    rightControls?: React.ReactNode;
    placeholder?: string;
    rollingPlaceholder?: { placeholder?: string; leaving: string | null; turn: number };
    suggestions?: SuggestionEntry[];
    suggestionsPlacement?: SuggestionsPlacement;
    suggestionsWithIntro?: boolean;
    wrapperClassName?: string;
    autoFocus?: boolean;
    typeToFocus?: boolean;
    focusKey?: string | number;
    focusSignal?: number;
    replyKey?: MessageQuote | null;
    history?: string[];
    carryDraft?: boolean;
}

/**
 * Reusable message input: auto-growing textarea, an attachment menu covering
 * images, audio, text and PDF files (gated by the given model modalities) plus
 * optional system-message and project instructions entries, a slot for model
 * controls and a single morphing send/stop button. Shared by the single chat and the compare
 * broadcast bar so the rich file handling lives in one place.
 *
 * The compact layout only holds while the message fits on one line: as soon as
 * it wraps, the controls drop to their own row and the text takes the whole
 * bubble, so a compact composer stays small at rest without cramping a long
 * message.
 *
 * With carryDraft, the handed-over draft is consumed once at mount, and the
 * latest draft is kept in a ref so the next composer can pick it up. When the
 * handed-over draft asks for the focus, the field takes it with the caret at the
 * end of the text, even on a touch device.
 *
 * @param onSubmit - Receives the trimmed text and attachments on send
 * @param onStop - Aborts the current generation while busy
 * @param busy - A generation is in progress (shows the stop button)
 * @param ready - The model is usable, so a non-empty input can be sent
 * @param disabledReason - Tooltip explaining why sending is unavailable
 * @param visionBlocked - The model rejects images
 * @param audioBlocked - The model rejects audio
 * @param onSystemMessage - Opens the system message dialog when provided
 * @param onProjectInstructions - Opens the read-only project instructions when provided
 * @param banner - Indicator rendered above the input, e.g. the system chip
 * @param notice - Strip at the top of the input card, e.g. why the model cannot answer
 * @param reply - Quoted excerpt chip rendered just above the input
 * @param rightControls - Controls rendered left of the send button
 * @param placeholder - Textarea placeholder override
 * @param rollingPlaceholder - A rotating placeholder to roll over the field, when one is set
 * @param suggestions - Starter suggestions to offer under the field while it is empty; pointing
 *        at one shows its prompt in the field, and choosing it sends the prompt, or writes it
 *        in the field when the suggestion says so
 * @param suggestionsPlacement - Where the suggestions are drawn: hanging under the field without
 *        taking room, or in a room of their own below it or above it, as in an embed
 * @param suggestionsWithIntro - Whether the welcome heading of an embed shares the frame, so the
 *        suggestions are dropped sooner
 * @param wrapperClassName - Class for the drop-zone wrapper
 * @param autoFocus - Focus the textarea on mount (e.g. landing on the home screen)
 * @param typeToFocus - Take the focus when the reader starts to write with nothing focused, so the
 *        field does not have to be clicked again; follows autoFocus when omitted
 * @param focusKey - When this value changes, refocus the textarea (e.g. after a model change)
 * @param focusSignal - A nonce that refocuses the textarea on each change (e.g. dismissing a
 *        sidebar menu)
 * @param replyKey - The pending reply quote; refocuses the textarea when a new reply is set
 * @param history - Past user messages (newest first) for arrow-up recall
 * @param carryDraft - Hand the unsent draft over to the composer that replaces this one when the
 *        compare opens or closes, and start from the one handed over
 */
export function ComposerShell({
    onSubmit,
    onStop,
    busy,
    ready,
    disabledReason,
    visionBlocked = false,
    audioBlocked = false,
    onSystemMessage,
    onProjectInstructions,
    banner,
    notice,
    reply,
    rightControls,
    placeholder,
    rollingPlaceholder,
    suggestions,
    suggestionsPlacement = "hanging",
    suggestionsWithIntro = false,
    wrapperClassName = "mx-auto max-w-3xl",
    autoFocus,
    typeToFocus = autoFocus,
    focusKey,
    focusSignal,
    replyKey,
    history,
    carryDraft = false,
}: ComposerShellProps) {
    const t = useTranslations("composer");
    const [handoff] = useState(() => (carryDraft ? peekDraft() : null));
    const [text, setText] = useState(handoff?.text ?? "");
    const [preview, setPreview] = useState<string | null>(null);
    const att = useAttachments({ visionBlocked, audioBlocked, initial: handoff?.attachments });
    const draftRef = useRef<ComposerDraft>({ text: "", attachments: [] });
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const boxRef = useRef<HTMLDivElement>(null);
    const rowRef = useRef<HTMLDivElement>(null);
    const historyIndex = useRef(-1);
    const sendOnEnter = useStore(settingsStore, (state) => state.settings.sendOnEnter);
    const sendOnEnterHint = useStore(settingsStore, (state) => state.settings.sendOnEnterHint);
    const narrow = useIsNarrow();
    const compact =
        useStore(settingsStore, (state) => state.settings.display.compactInput) && !narrow;
    const fitsCompact = useCompactFit(textareaRef, boxRef, compact, text);
    const compactRow = compact && fitsCompact;
    useFlip(compactRow, boxRef, rowRef);
    const lastFocusKey = useRef(focusKey);
    const lastFocusSignal = useRef(focusSignal);
    const lastReplyKey = useRef(replyKey);

    /**
     * Focuses the textarea, except on mobile where the on-screen keyboard can be disruptive.
     * Also used as the target of focusKey changes, e.g. to refocus after a model switch.
     */
    const focusInput = useCallback(() => {
        if (window.matchMedia("(pointer: coarse)").matches) return;
        textareaRef.current?.focus();
    }, []);

    useEffect(() => {
        if (autoFocus) focusInput();
    }, [autoFocus, focusInput]);

    useTypeToFocus(Boolean(typeToFocus), focusInput);

    useEffect(() => {
        if (handoff) clearDraft();
    }, [handoff]);

    useEffect(() => {
        if (!handoff?.focus) return;

        // The person chose to write here, so the keyboard is welcome even on a touch device
        const frame = requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (!el) return;
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
        });
        return () => cancelAnimationFrame(frame);
    }, [handoff]);

    useEffect(() => {
        draftRef.current = { text, attachments: att.attachments };
    });

    useEffect(
        () => (carryDraft ? registerDraftSource(() => draftRef.current) : undefined),
        [carryDraft],
    );

    useEffect(() => {
        if (focusKey === undefined || focusKey === lastFocusKey.current) return;
        lastFocusKey.current = focusKey;
        const frame = requestAnimationFrame(focusInput);
        return () => cancelAnimationFrame(frame);
    }, [focusKey, focusInput]);

    useEffect(() => {
        if (focusSignal === undefined || focusSignal === lastFocusSignal.current) return;
        lastFocusSignal.current = focusSignal;
        const frame = requestAnimationFrame(focusInput);
        return () => cancelAnimationFrame(frame);
    }, [focusSignal, focusInput]);

    useEffect(() => {
        if (!replyKey || replyKey === lastReplyKey.current) return;
        lastReplyKey.current = replyKey;
        const frame = requestAnimationFrame(focusInput);
        return () => cancelAnimationFrame(frame);
    }, [replyKey, focusInput]);

    useEffect(() => {
        historyIndex.current = -1;
    }, [history]);

    useEffect(() => {
        const el = textareaRef.current;
        if (!el || CSS.supports("field-sizing", "content")) return;
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight}px`;
    }, [text]);

    const hasInput = Boolean(text.trim()) || att.attachments.length > 0;
    const canSend = ready && !busy && hasInput;

    const submit = () => {
        if (!canSend) return;
        const pendingText = text;
        const pendingAttachments = att.attachments;
        setText("");
        att.setAttachments([]);
        historyIndex.current = -1;
        onSubmit(pendingText, pendingAttachments);
    };

    /**
     * Send the prompt of a starter suggestion, with the attachments already in the field.
     *
     * @param prompt - Prompt of the chosen suggestion
     */
    const sendPrompt = (prompt: string) => {
        if (!ready || busy) return;
        const pendingAttachments = att.attachments;
        setText("");
        setPreview(null);
        att.setAttachments([]);
        historyIndex.current = -1;
        onSubmit(prompt, pendingAttachments);
    };

    /**
     * Write the prompt of a starter suggestion in the field and put the caret after it, for the
     * person to complete. The keyboard is welcome even on a touch device, as they chose to write.
     *
     * @param prompt - Prompt of the chosen suggestion
     */
    const fillPrompt = (prompt: string) => {
        setPreview(null);
        setText(prompt);
        requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (!el) return;
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
        });
    };

    const chooseSuggestion = (suggestion: Suggestion) => {
        if (suggestion.send === false) fillPrompt(suggestion.prompt);
        else sendPrompt(suggestion.prompt);
    };

    const recall = (value: string) => {
        setText(value);
        requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (!el) return;
            el.setSelectionRange(el.value.length, el.value.length);
        });
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (event.key === "ArrowUp" && history && history.length > 0) {
            if (historyIndex.current >= 0 || text === "") {
                event.preventDefault();
                historyIndex.current = Math.min(historyIndex.current + 1, history.length - 1);
                recall(history[historyIndex.current]);
                return;
            }
        }
        if (event.key === "ArrowDown" && history && historyIndex.current >= 0) {
            event.preventDefault();
            historyIndex.current -= 1;
            recall(historyIndex.current < 0 ? "" : history[historyIndex.current]);
            return;
        }
        if (
            event.key === "Enter" &&
            !event.shiftKey &&
            sendOnEnter &&
            !event.nativeEvent.isComposing
        ) {
            event.preventDefault();
            submit();
        }
    };

    const handleDrop = (event: React.DragEvent) => {
        att.handleDrop(event);
        focusInput();
    };

    // Same button for both, so each icon mounts again and fades in as the other leaves.
    const swapIcon = "animate-in fade-in-0 zoom-in-75 duration-150 motion-reduce:animate-none";

    const sendButton = busy ? (
        <Button
            type="button"
            size="icon"
            variant="secondary"
            aria-label={t("stop")}
            onClick={onStop}
        >
            <Square key="stop" className={swapIcon} aria-hidden="true" />
        </Button>
    ) : (
        <Button
            type="button"
            size="icon"
            aria-label={t("send")}
            disabled={!canSend}
            onClick={submit}
        >
            <ArrowUp key="send" className={swapIcon} aria-hidden="true" />
        </Button>
    );

    const sendControl =
        disabledReason && !busy ? (
            <Tooltip>
                <TooltipTrigger asChild>
                    <span tabIndex={0}>{sendButton}</span>
                </TooltipTrigger>
                <TooltipContent>{disabledReason}</TooltipContent>
            </Tooltip>
        ) : (
            sendButton
        );

    const attachmentMenu = (
        <AttachmentMenu
            visionBlocked={visionBlocked}
            audioBlocked={audioBlocked}
            onImageFiles={(files) => void att.addImageFiles(files)}
            onAudioFiles={(files) => void att.addAudioFiles(files)}
            onTextFiles={(files) => void att.addTextFiles(files)}
            onPdfFiles={(files) => void att.addPdfFiles(files)}
            onSystemMessage={onSystemMessage}
            onProjectInstructions={onProjectInstructions}
            onAfterPick={focusInput}
        />
    );

    const rolling = rollingPlaceholder?.placeholder !== undefined ? rollingPlaceholder : null;

    // The prompt under the pointer takes the place of the rolling placeholder, drawn the same way
    const overlay = preview !== null ? { placeholder: preview, leaving: null, turn: -1 } : rolling;
    const textarea = (
        <textarea
            ref={textareaRef}
            value={text}
            onChange={(event) => {
                historyIndex.current = -1;
                setText(event.target.value);
            }}
            onKeyDown={handleKeyDown}
            onPaste={att.handlePaste}
            placeholder={overlay ? " " : (placeholder ?? t("placeholder"))}
            aria-label={t("placeholder")}
            rows={1}
            className={cn(
                "peer field-sizing-content block max-h-48 min-h-8 w-full resize-none overflow-x-hidden bg-transparent px-2 py-1.5 text-base outline-none placeholder:overflow-hidden placeholder:text-ellipsis placeholder:text-muted-foreground placeholder:whitespace-nowrap",
                compactRow && "max-h-9 pr-0",
            )}
        />
    );

    // The field always sits in this box, so the overlay can come and go without remounting it
    const textareaEl = (
        <div
            className={cn(
                "relative min-w-0",
                compactRow ? "flex-1" : "order-first w-full basis-full",
            )}
        >
            {textarea}
            {overlay && (
                <RollingPlaceholder
                    text={overlay.placeholder ?? ""}
                    leaving={overlay.leaving}
                    turn={overlay.turn}
                    fade={preview !== null}
                />
            )}
        </div>
    );

    return (
        <div
            className={wrapperClassName}
            onDrop={handleDrop}
            onDragOver={(event) => event.preventDefault()}
        >
            {suggestions && suggestions.length > 0 && suggestionsPlacement === "above" && (
                <Suggestions
                    entries={suggestions}
                    placement={suggestionsPlacement}
                    withIntro={suggestionsWithIntro}
                    disabled={!ready || busy}
                    hidden={text !== ""}
                    onPreview={setPreview}
                    onChoose={chooseSuggestion}
                />
            )}
            {banner}
            <ComposerAttachments attachments={att.attachments} onRemove={att.remove} />
            <div
                ref={boxRef}
                className={cn(
                    "overflow-hidden rounded-bubble border border-input bg-card/60 shadow-surface backdrop-blur-sm transition-shadow focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/40",
                    compact ? "p-1.5" : "p-2",
                )}
            >
                {notice && (
                    <div
                        className={cn(
                            "overflow-hidden border-b border-input/60",
                            compact ? "-mx-1.5 -mt-1.5 mb-1.5" : "-mx-2 -mt-2 mb-2",
                        )}
                    >
                        {notice}
                    </div>
                )}
                {reply}
                <div
                    ref={rowRef}
                    className={cn(
                        "flex items-center",
                        compactRow ? "gap-1" : "flex-wrap gap-x-1.5",
                    )}
                >
                    {attachmentMenu}
                    {textareaEl}
                    <div
                        className={cn(
                            "flex min-w-0 items-center",
                            compactRow ? "gap-1" : "ml-auto gap-1.5",
                        )}
                    >
                        {rightControls}
                        {sendControl}
                    </div>
                </div>
            </div>
            {sendOnEnter && sendOnEnterHint && (
                <p className="mt-1.5 hidden text-center text-xs text-foreground/70 md:block">
                    {t.rich("enterHint", { kbd: (chunks) => <Kbd>{chunks}</Kbd> })}
                </p>
            )}
            {suggestions && suggestions.length > 0 && suggestionsPlacement !== "above" && (
                <Suggestions
                    entries={suggestions}
                    placement={suggestionsPlacement}
                    withIntro={suggestionsWithIntro}
                    disabled={!ready || busy}
                    hidden={text !== ""}
                    onPreview={setPreview}
                    onChoose={chooseSuggestion}
                />
            )}
        </div>
    );
}
