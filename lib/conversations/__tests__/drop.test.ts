import { describe, expect, it } from "vitest";

import {
    type DropZone,
    edgeSpeed,
    pastThreshold,
    readDropTarget,
    resolveDrop,
    sameTarget,
    targetAt,
} from "../drop";

const PROJECTS = ["a", "b"];

/**
 * A box from its left, top, width and height.
 *
 * @param left - Left edge
 * @param top - Top edge
 * @param width - Width
 * @param height - Height
 */
function box(left: number, top: number, width: number, height: number) {
    return { left, top, right: left + width, bottom: top + height };
}

describe("readDropTarget", () => {
    it("reads the three kinds", () => {
        expect(readDropTarget("project", "a")).toEqual({ kind: "project", projectId: "a" });
        expect(readDropTarget("loose", undefined)).toEqual({ kind: "loose" });
        expect(readDropTarget("new", undefined)).toEqual({ kind: "new" });
    });

    it("ignores a project without id and an unknown kind", () => {
        expect(readDropTarget("project", undefined)).toBeNull();
        expect(readDropTarget("project", "")).toBeNull();
        expect(readDropTarget("pinned", "a")).toBeNull();
        expect(readDropTarget(undefined, undefined)).toBeNull();
    });
});

describe("resolveDrop", () => {
    it("moves a loose conversation into a project", () => {
        expect(resolveDrop({}, { kind: "project", projectId: "a" }, PROJECTS)).toEqual({
            kind: "move",
            projectId: "a",
        });
    });

    it("moves a conversation from one project to another", () => {
        expect(
            resolveDrop({ projectId: "a" }, { kind: "project", projectId: "b" }, PROJECTS),
        ).toEqual({ kind: "move", projectId: "b" });
    });

    it("does nothing on the project the conversation is already in", () => {
        expect(
            resolveDrop({ projectId: "a" }, { kind: "project", projectId: "a" }, PROJECTS),
        ).toBeNull();
    });

    it("does nothing on a project that is gone", () => {
        expect(resolveDrop({}, { kind: "project", projectId: "gone" }, PROJECTS)).toBeNull();
    });

    it("takes a conversation out of its project on the loose group", () => {
        expect(resolveDrop({ projectId: "a" }, { kind: "loose" }, PROJECTS)).toEqual({
            kind: "move",
            projectId: null,
        });
    });

    it("does nothing for a loose conversation on the loose group", () => {
        expect(resolveDrop({}, { kind: "loose" }, PROJECTS)).toBeNull();
    });

    it("counts a conversation of a deleted project as loose", () => {
        expect(resolveDrop({ projectId: "gone" }, { kind: "loose" }, PROJECTS)).toBeNull();
        expect(
            resolveDrop({ projectId: "gone" }, { kind: "project", projectId: "a" }, PROJECTS),
        ).toEqual({ kind: "move", projectId: "a" });
    });

    it("asks for a new project from anywhere", () => {
        expect(resolveDrop({}, { kind: "new" }, PROJECTS)).toEqual({ kind: "create" });
        expect(resolveDrop({ projectId: "a" }, { kind: "new" }, [])).toEqual({ kind: "create" });
    });

    it("does nothing without a target", () => {
        expect(resolveDrop({ projectId: "a" }, null, PROJECTS)).toBeNull();
    });
});

describe("sameTarget", () => {
    it("compares kinds and projects", () => {
        expect(sameTarget(null, null)).toBe(true);
        expect(sameTarget({ kind: "loose" }, null)).toBe(false);
        expect(sameTarget(null, { kind: "new" })).toBe(false);
        expect(sameTarget({ kind: "loose" }, { kind: "loose" })).toBe(true);
        expect(sameTarget({ kind: "loose" }, { kind: "new" })).toBe(false);
        expect(
            sameTarget({ kind: "project", projectId: "a" }, { kind: "project", projectId: "a" }),
        ).toBe(true);
        expect(
            sameTarget({ kind: "project", projectId: "a" }, { kind: "project", projectId: "b" }),
        ).toBe(false);
    });
});

describe("targetAt", () => {
    const zones: DropZone[] = [
        { target: { kind: "project", projectId: "a" }, box: box(0, 0, 200, 100) },
        { target: { kind: "new" }, box: box(0, 0, 200, 20) },
        { target: { kind: "loose" }, box: box(0, 300, 200, 100) },
    ];
    const clip = box(0, 0, 200, 350);

    it("finds the zone under the point", () => {
        expect(targetAt(zones, 50, 60, clip)).toEqual({ kind: "project", projectId: "a" });
        expect(targetAt(zones, 50, 320, clip)).toEqual({ kind: "loose" });
    });

    it("prefers the smallest of two overlapping zones", () => {
        expect(targetAt(zones, 50, 10, clip)).toEqual({ kind: "new" });
    });

    it("finds nothing between zones", () => {
        expect(targetAt(zones, 50, 200, clip)).toBeNull();
    });

    it("finds nothing outside the visible part of the list", () => {
        expect(targetAt(zones, 50, 360, clip)).toBeNull();
        expect(targetAt(zones, 250, 60, clip)).toBeNull();
    });

    it("includes the left and top edges but not the right and bottom ones", () => {
        expect(targetAt(zones, 0, 300, clip)).toEqual({ kind: "loose" });
        expect(targetAt(zones, 50, 100, clip)).toBeNull();
        expect(targetAt(zones, 200, 60, box(0, 0, 300, 350))).toBeNull();
    });

    it("excludes the right and bottom edges of the visible part", () => {
        expect(targetAt(zones, 200, 320, clip)).toBeNull();
        expect(targetAt(zones, 50, 350, box(0, 0, 200, 350))).toBeNull();
    });
});

describe("pastThreshold", () => {
    it("keeps a short move a click", () => {
        expect(pastThreshold({ x: 10, y: 10 }, { x: 13, y: 13 })).toBe(false);
    });

    it("starts a drag from 5 pixels away", () => {
        expect(pastThreshold({ x: 10, y: 10 }, { x: 15, y: 10 })).toBe(true);
        expect(pastThreshold({ x: 10, y: 10 }, { x: 13, y: 14 })).toBe(true);
    });

    it("takes another threshold", () => {
        expect(pastThreshold({ x: 0, y: 0 }, { x: 5, y: 0 }, 8)).toBe(false);
    });
});

describe("edgeSpeed", () => {
    it("does not scroll in the middle", () => {
        expect(edgeSpeed(300, 100, 500)).toBe(0);
        expect(edgeSpeed(140, 100, 500)).toBe(0);
        expect(edgeSpeed(460, 100, 500)).toBe(0);
    });

    it("scrolls up near the top and down near the bottom", () => {
        expect(edgeSpeed(120, 100, 500)).toBe(-6);
        expect(edgeSpeed(480, 100, 500)).toBe(6);
    });

    it("scrolls at full speed at and beyond the edges", () => {
        expect(edgeSpeed(100, 100, 500)).toBe(-12);
        expect(edgeSpeed(40, 100, 500)).toBe(-12);
        expect(edgeSpeed(500, 100, 500)).toBe(12);
        expect(edgeSpeed(900, 100, 500)).toBe(12);
    });

    it("shares a short list between the two bands", () => {
        expect(edgeSpeed(105, 100, 140)).toBe(-9);
        expect(edgeSpeed(135, 100, 140)).toBe(9);
    });

    it("does not scroll a list without height", () => {
        expect(edgeSpeed(100, 100, 100)).toBe(0);
    });
});
