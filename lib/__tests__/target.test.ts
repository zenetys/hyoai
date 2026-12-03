import { describe, expect, it } from "vitest";

import { describeTarget, isMixedContent } from "@/lib/target";

describe("describeTarget", () => {
    const page = new URL("https://chat.example.com/app");

    it("compares the origins and spots a local server reached from a public page", () => {
        const target = describeTarget(new URL("http://192.168.1.20:8080/v1"), page);
        expect(target).toEqual({ crossOrigin: true, localNetwork: true, mixedContent: true });
        expect(describeTarget(new URL("https://chat.example.com/mcp"), page)).toEqual({
            crossOrigin: false,
            localNetwork: false,
            mixedContent: false,
        });
    });
});

describe("isMixedContent", () => {
    const https = new URL("https://chat.example.com/app/");

    it("flags a plain http address outside the loopback, reached from an https page", () => {
        expect(isMixedContent("http://192.168.1.20:8080/v1/models", https)).toBe(true);
        expect(isMixedContent("http://llm.lan:8080", https)).toBe(true);
        expect(isMixedContent("https://llm.example.com/v1", https)).toBe(false);
    });

    it("lets the loopback through, as a browser does", () => {
        expect(isMixedContent("http://localhost:11434", https)).toBe(false);
        expect(isMixedContent("http://127.0.0.1:8787/v1", https)).toBe(false);
        expect(isMixedContent("http://[::1]:8080", https)).toBe(false);
    });

    it("never counts a relative address, a plain http page or a field half typed", () => {
        expect(isMixedContent("/llm", https)).toBe(false);
        expect(isMixedContent("./llm", https)).toBe(false);
        expect(isMixedContent("http://llm.lan", new URL("http://chat.lan/"))).toBe(false);
        expect(isMixedContent("", https)).toBe(false);
        expect(isMixedContent("http://", https)).toBe(false);
        expect(isMixedContent("ht", https)).toBe(false);
        expect(isMixedContent("http://llm.lan", null)).toBe(false);
    });
});
