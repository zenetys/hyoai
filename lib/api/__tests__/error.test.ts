import { afterEach, describe, expect, it, vi } from "vitest";

import { mapThrownError } from "@/lib/api/error";
import { ApiError } from "@/types/api";

/**
 * Pretend the page is served from an address.
 *
 * @param href - Address of the page
 */
function pageAt(href: string): void {
    vi.stubGlobal("window", { location: { href } });
}

describe("mapThrownError", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("tells a blocked http address from a network failure", () => {
        pageAt("https://chat.example.com/");
        const blocked = mapThrownError(
            new TypeError("Failed to fetch"),
            "network",
            "http://192.168.1.20:8080/v1/models",
        );
        expect(blocked.kind).toBe("mixedContent");
        const down = mapThrownError(
            new TypeError("Failed to fetch"),
            "network",
            "https://llm.example.com/v1/models",
        );
        expect(down.kind).toBe("network");
        expect(mapThrownError(new TypeError("Failed to fetch"), "network").kind).toBe("network");
    });

    it("keeps a plain http page and the loopback as network failures", () => {
        pageAt("http://chat.lan/");
        expect(mapThrownError(new TypeError("x"), "network", "http://llm.lan/v1").kind).toBe(
            "network",
        );
        pageAt("https://chat.example.com/");
        expect(mapThrownError(new TypeError("x"), "network", "http://127.0.0.1:8787/v1").kind).toBe(
            "network",
        );
    });

    it("keeps the other kinds", () => {
        pageAt("https://chat.example.com/");
        const url = "http://192.168.1.20:8080/v1";
        const timeout = new Error("t");
        timeout.name = "TimeoutError";
        const abort = new Error("a");
        abort.name = "AbortError";
        expect(mapThrownError(timeout, "network", url).kind).toBe("timeout");
        expect(mapThrownError(abort, "network", url).kind).toBe("aborted");
        const given = new ApiError("auth", "no", 401);
        expect(mapThrownError(given, "network", url)).toBe(given);
        expect(mapThrownError("boom", "stream", url).kind).toBe("stream");
    });
});
