import { describe, expect, it } from "vitest";

import { errorText } from "@/lib/chat/errors";
import type { MessageNode } from "@/types/chat";

describe("errorText", () => {
    const t = ((key: string) => key) as Parameters<typeof errorText>[0];
    const failed = (errorKind: string) => ({ errorKind }) as MessageNode;

    it("has its own text for an http model blocked from an https page", () => {
        expect(errorText(t, failed("mixedContent"))).toBe("errorMixedContent");
        expect(errorText(t, failed("network"))).toBe("errorNetwork");
    });
});
