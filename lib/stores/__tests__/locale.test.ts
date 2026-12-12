import { describe, expect, it } from "vitest";

import { resolveLocale } from "../locale";

describe("resolveLocale", () => {
    it("keeps the saved choice over the browser language", () => {
        expect(resolveLocale("en", "fr-FR")).toBe("en");
        expect(resolveLocale("fr", "en-US")).toBe("fr");
    });

    it("follows a browser language that is offered, with or without a region", () => {
        expect(resolveLocale(null, "fr")).toBe("fr");
        expect(resolveLocale(null, "fr-CA")).toBe("fr");
        expect(resolveLocale(null, "en-GB")).toBe("en");
    });

    it("falls back to English for a browser language that is not offered", () => {
        expect(resolveLocale(null, "de-CH")).toBe("en");
        expect(resolveLocale(null, "zh")).toBe("en");
    });

    it("falls back to English without a browser language", () => {
        expect(resolveLocale(null, "")).toBe("en");
        expect(resolveLocale(undefined, undefined)).toBe("en");
    });

    it("ignores a saved value that is not a locale", () => {
        expect(resolveLocale("de", "fr")).toBe("fr");
        expect(resolveLocale("de", "es")).toBe("en");
    });
});
