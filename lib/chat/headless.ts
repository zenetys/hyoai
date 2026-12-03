import { streamChatCompletion } from "@/lib/api/chat";
import { endingMessage } from "@/lib/chat/endings";
import { parseContextOverflow } from "@/lib/documents/compaction";
import type { EmbedErrorCode } from "@/lib/embed/embed";
import { getActiveEntry, getUpstreamModel, modelsStore } from "@/lib/stores/models";
import { settingsStore } from "@/lib/stores/settings";
import { ApiError, type ApiErrorKind, type ApiMessage, type ChatRequestParams } from "@/types/api";
import type { ModelConfig } from "@/types/server";

// Longest a run waits for the URL-forced model's upstream id to resolve.
const MODEL_WAIT_MS = 10000;

/**
 * Sinks for a headless run's streamed result. Exactly one terminal callback
 * (onDone or onError) fires per run, after zero or more onChunk deltas; an
 * aborted run fires none.
 *
 * @param onChunk - One content delta as it streams in
 * @param onUsage - Exact token counts the server reported, called just before onDone and only
 *   when it reported some
 * @param onDone - Final assembled text once the stream completes
 * @param onError - Human-readable failure message, with its class when it could be told; no
 *   further callbacks follow
 */
export interface HeadlessCallbacks {
    onChunk: (delta: string) => void;
    onUsage?: (usage: HeadlessUsage) => void;
    onDone: (text: string) => void;
    onError: (message: string, detail?: HeadlessErrorDetail) => void;
}

/**
 * Token counts of a run. The prompt count includes the tokens the server served from its cache.
 */
export interface HeadlessUsage {
    promptTokens?: number;
    completionTokens?: number;
}

/**
 * Class of a failed run: the code, and for a context overflow the tokens the request needed and
 * the window the server offers.
 */
export interface HeadlessErrorDetail {
    code?: EmbedErrorCode;
    requested?: number;
    available?: number;
}

/**
 * Tell what kind of failure an error message and its API kind describe. A context overflow is
 * recognised by its message, whatever the status the server answered with.
 *
 * @param message - Error message of the server or the client
 * @param kind - Kind of the API error, when it came from one
 * @returns The class of the failure, empty when it matches none
 */
export function classifyRunError(message: string, kind?: ApiErrorKind): HeadlessErrorDetail {
    const overflow = parseContextOverflow(message);
    if (overflow) return { code: "context_overflow", ...overflow };
    switch (kind) {
        case "aborted":
            return { code: "aborted" };
        case "http":
        case "auth":
            return { code: "http" };
        case "network":
        case "mixedContent":
        case "timeout":
        case "stream":
            return { code: "network" };
        default:
            return {};
    }
}

/**
 * Per-run overrides of a headless run. Each one replaces the stored setting for
 * that run only; an absent one keeps the setting.
 *
 * @param systemPrompt - System prompt for this run; an empty string sends none
 * @param temperature - Sampling temperature for this run
 * @param maxTokens - Completion token limit for this run
 * @param thinking - false switches the thinking fragment off for this run
 */
export interface HeadlessOptions {
    systemPrompt?: string;
    temperature?: number;
    maxTokens?: number;
    thinking?: boolean;
}

/**
 * Pick the run options out of an untrusted bridge message. A value of the wrong
 * type is ignored, the way the URL parser ignores a non-numeric temperature.
 *
 * @param data - Fields of the run message
 * @returns The valid options, with no key for an absent or ignored one
 */
export function parseRunOptions(data: Record<string, unknown>): HeadlessOptions {
    const options: HeadlessOptions = {};
    if (typeof data.systemPrompt === "string") options.systemPrompt = data.systemPrompt;
    if (typeof data.temperature === "number" && Number.isFinite(data.temperature)) {
        options.temperature = data.temperature;
    }
    if (typeof data.maxTokens === "number" && Number.isFinite(data.maxTokens)) {
        options.maxTokens = data.maxTokens;
    }
    if (typeof data.thinking === "boolean") options.thinking = data.thinking;
    return options;
}

/**
 * Resolve the active entry and its upstream model, waiting up to MODEL_WAIT_MS
 * for model discovery to finish. A host may fire "run" the instant the widget is
 * ready, before the forced model's list has loaded; without the wait such a run
 * would fail spuriously. Resolves null if no model becomes available in time or
 * the signal aborts first.
 *
 * @param signal - Aborts the wait
 * @returns The resolved entry and upstream model, or null
 */
function waitForActiveModel(
    signal: AbortSignal,
): Promise<{ entry: ModelConfig; model: string } | null> {
    const resolveNow = () => {
        const entry = getActiveEntry();
        const model = entry ? getUpstreamModel(entry) : null;
        return entry && model ? { entry, model } : null;
    };

    const immediate = resolveNow();
    if (immediate) return Promise.resolve(immediate);

    return new Promise((resolve) => {
        if (signal.aborted) return resolve(null);

        let unsubscribe = () => {};
        let done = false;
        const finish = (value: { entry: ModelConfig; model: string } | null) => {
            if (done) return;
            done = true;
            unsubscribe();
            signal.removeEventListener("abort", onAbort);
            resolve(value);
        };
        const onAbort = () => finish(null);

        unsubscribe = modelsStore.subscribe(() => {
            const ready = resolveNow();
            if (ready) finish(ready);
        });
        setTimeout(() => finish(resolveNow()), MODEL_WAIT_MS);
        signal.addEventListener("abort", onAbort, { once: true });
    });
}

/**
 * Run a one-shot completion off the active (URL-forced) model without touching
 * any conversation: the system prompt and sampling come from the settings as they
 * stand when the run starts (the system prompt is set by the host's config
 * message) unless the run carries its own, the command is the sole user turn, and
 * content deltas stream back through the callbacks. Reasoning and other events are
 * dropped so the host receives just the answer. Backs the embed's headless "run"
 * bridge action, so a host can compute a result (e.g. a summary) in a hidden iframe
 * without showing the chat.
 *
 * @param command - User instruction to run; the host bakes in any context or count
 * @param cb - Streaming result sinks
 * @param signal - Aborts the request and the stream
 * @param options - Overrides of this run alone; the stored settings are never modified
 */
export async function runHeadless(
    command: string,
    cb: HeadlessCallbacks,
    signal: AbortSignal,
    options: HeadlessOptions = {},
): Promise<void> {
    const settings = settingsStore.getState().settings;
    const resolved = await waitForActiveModel(signal);
    if (signal.aborted) return;
    if (!resolved) {
        cb.onError("no model available");
        return;
    }
    const { entry, model } = resolved;

    const systemPrompt = options.systemPrompt ?? settings.systemPrompt;
    const messages: ApiMessage[] = [];
    if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
    messages.push({ role: "user", content: command });

    const sampling = { ...settings.sampling };
    if (options.temperature !== undefined) sampling.temperature = options.temperature;
    if (options.maxTokens !== undefined) sampling.maxTokens = options.maxTokens;

    const params: ChatRequestParams = {
        model,
        messages,
        sampling,
        penalties: settings.penalties,
        thinking: options.thinking,
    };

    let text = "";
    let settled = false;

    // The usage event is exact; the timings carry the tokens the server processed plus its cache hits
    const usage: HeadlessUsage = {};
    let cached = 0;

    const done = () => {
        if (settled || signal.aborted) return;
        settled = true;
        const prompt = usage.promptTokens === undefined ? undefined : usage.promptTokens + cached;
        if (prompt !== undefined || usage.completionTokens !== undefined) {
            cb.onUsage?.({ promptTokens: prompt, completionTokens: usage.completionTokens });
        }
        cb.onDone(text);
    };

    const fail = (message: string, kind?: ApiErrorKind) => {
        if (settled || signal.aborted) return;
        settled = true;
        cb.onError(message, classifyRunError(message, kind));
    };

    try {
        for await (const event of streamChatCompletion(entry, params, signal)) {
            if (signal.aborted) return;
            if (event.type === "content") {
                text += event.text;
                cb.onChunk(event.text);
            } else if (event.type === "usage") {
                usage.promptTokens = event.usage.promptTokens;
                usage.completionTokens = event.usage.completionTokens;
                cached = 0;
            } else if (event.type === "timings") {
                if (event.timings.promptTokens !== undefined) {
                    usage.promptTokens = event.timings.promptTokens;
                    cached = event.timings.cachedTokens ?? 0;
                }
                if (event.timings.completionTokens !== undefined) {
                    usage.completionTokens = event.timings.completionTokens;
                }
            } else if (event.type === "finish") {
                if (event.reason === "truncated") fail(endingMessage("truncated"));
                else done();
                return;
            } else if (event.type === "error") {
                fail(event.error.message, event.error.kind);
                return;
            }
        }
        done();
    } catch (error) {
        if (signal.aborted) return;
        fail(
            error instanceof Error ? error.message : String(error),
            error instanceof ApiError ? error.kind : undefined,
        );
    }
}
