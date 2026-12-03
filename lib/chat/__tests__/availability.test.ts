import { afterEach, describe, expect, it, vi } from "vitest";

import { isMixedContentReason, type PaneAvailability } from "@/lib/chat/availability";
import type { ModelConfig } from "@/types/server";

/**
 * Build an unavailable result for a server at an address.
 *
 * @param reason - Why the model cannot answer
 * @param baseUrl - Address of the server, or null for no entry
 * @returns The result
 */
function unavailable(
    reason: "unreachable" | "timeout",
    baseUrl: string | null,
): Extract<PaneAvailability, { state: "unavailable" }> {
    const entry = baseUrl ? ({ baseUrl } as ModelConfig) : null;
    return { state: "unavailable", reason, transient: true, checking: false, entry };
}

describe("isMixedContentReason", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("flags an unreachable http server on an https page", () => {
        vi.stubGlobal("window", { location: { href: "https://chat.example.com/" } });
        expect(isMixedContentReason(unavailable("unreachable", "http://192.168.1.20:8080"))).toBe(
            true,
        );
    });

    it("leaves out the loopback, an https server, a timeout and a missing entry", () => {
        vi.stubGlobal("window", { location: { href: "https://chat.example.com/" } });
        expect(isMixedContentReason(unavailable("unreachable", "http://127.0.0.1:8787"))).toBe(
            false,
        );
        expect(isMixedContentReason(unavailable("unreachable", "https://llm.example.com"))).toBe(
            false,
        );
        expect(isMixedContentReason(unavailable("timeout", "http://192.168.1.20:8080"))).toBe(
            false,
        );
        expect(isMixedContentReason(unavailable("unreachable", null))).toBe(false);
    });

    it("leaves out any address on an http page", () => {
        vi.stubGlobal("window", { location: { href: "http://chat.example.com/" } });
        expect(isMixedContentReason(unavailable("unreachable", "http://192.168.1.20:8080"))).toBe(
            false,
        );
    });
});
