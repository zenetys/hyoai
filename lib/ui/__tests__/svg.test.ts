import { describe, expect, it, vi } from "vitest";

import { isSvgFence, type ParsedRoot, toImageSvg } from "../svg";

const NAMESPACE = "http://www.w3.org/2000/svg";

// A parser that behaves like the browser's for a well-formed document: it reads the declared namespace
const parse = (markup: string): ParsedRoot => ({
    nodeName: "svg",
    namespaceURI: markup.includes(`xmlns="${NAMESPACE}"`) ? NAMESPACE : null,
});

describe("toImageSvg", () => {
    it("returns the markup of a complete svg that declares its namespace", () => {
        const source = `<svg xmlns="${NAMESPACE}" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`;

        expect(toImageSvg(source, parse)).toBe(source);
    });

    it("adds the namespace models leave out", () => {
        const result = toImageSvg('<svg viewBox="0 0 10 10"><circle r="4"/></svg>', parse);

        expect(result).toBe(`<svg xmlns="${NAMESPACE}" viewBox="0 0 10 10"><circle r="4"/></svg>`);
    });

    it("adds the default namespace when only a prefixed one is declared", () => {
        const result = toImageSvg('<svg xmlns:xlink="http://www.w3.org/1999/xlink"></svg>', parse);

        expect(result).toContain(`<svg xmlns="${NAMESPACE}" xmlns:xlink=`);
    });

    it("trims the text around the document", () => {
        const source = `<svg xmlns="${NAMESPACE}"></svg>`;

        expect(toImageSvg(`\n\n  ${source}\n`, parse)).toBe(source);
    });

    it("accepts an XML prolog and comments before the root element", () => {
        const source = `<?xml version="1.0"?>\n<!-- a chart -->\n<svg xmlns="${NAMESPACE}"></svg>`;

        expect(toImageSvg(source, parse)).toBe(source);
    });

    it("reads the root element whatever its case", () => {
        expect(toImageSvg(`<SVG xmlns="${NAMESPACE}"></SVG>`, parse)).not.toBeNull();
    });

    it("rejects text that does not start with an svg element, without parsing it", () => {
        const spy = vi.fn(parse);

        expect(toImageSvg("", spy)).toBeNull();
        expect(toImageSvg("   ", spy)).toBeNull();
        expect(toImageSvg("<div><svg></svg></div>", spy)).toBeNull();
        expect(toImageSvg("<svg-icon></svg-icon>", spy)).toBeNull();
        expect(toImageSvg("not an image", spy)).toBeNull();
        expect(spy).not.toHaveBeenCalled();
    });

    it("rejects a document the parser cannot read, as when the fence is still streaming", () => {
        const failing = (): ParsedRoot => ({
            nodeName: "parsererror",
            namespaceURI: "http://www.w3.org/1999/xhtml",
        });

        expect(toImageSvg(`<svg xmlns="${NAMESPACE}"><rect`, failing)).toBeNull();
    });

    it("rejects a root element in another namespace", () => {
        const other = `<svg xmlns="http://example.com/other"></svg>`;
        const foreign = (): ParsedRoot => ({
            nodeName: "svg",
            namespaceURI: "http://example.com/other",
        });

        expect(toImageSvg(other, foreign)).toBeNull();
    });
});

describe("isSvgFence", () => {
    const drawing = `<svg xmlns="${NAMESPACE}" viewBox="0 0 10 10"><circle r="4"/></svg>`;

    it("takes a fence labeled svg whatever its content", () => {
        expect(isSvgFence("svg", drawing, parse)).toBe(true);
        expect(isSvgFence("svg", "<svg><rect", parse)).toBe(true);
    });

    it("takes an xml or html fence that holds a complete svg document", () => {
        expect(isSvgFence("xml", drawing, parse)).toBe(true);
        expect(isSvgFence("html", drawing, parse)).toBe(true);
    });

    it("takes a fence with no language that holds a complete svg document", () => {
        expect(isSvgFence("", `\n${drawing}\n`, parse)).toBe(true);
    });

    it("takes a drawing without a namespace, as the model wrote it", () => {
        expect(isSvgFence("xml", '<svg viewBox="0 0 10 10"><circle r="4"/></svg>', parse)).toBe(
            true,
        );
    });

    it("leaves a fragment or malformed markup in an xml fence as ordinary code", () => {
        const failing = (): ParsedRoot => ({ nodeName: "parsererror", namespaceURI: null });

        expect(isSvgFence("xml", '<g><circle r="4"/></g>', parse)).toBe(false);
        expect(isSvgFence("xml", "<div><svg></svg></div>", parse)).toBe(false);
        expect(isSvgFence("xml", `<svg xmlns="${NAMESPACE}"><rect`, failing)).toBe(false);
    });

    it("does not parse a fence that does not start like an svg", () => {
        const spy = vi.fn(parse);

        expect(isSvgFence("python", "print('<svg>')", spy)).toBe(false);
        expect(isSvgFence("", "", spy)).toBe(false);
        expect(spy).not.toHaveBeenCalled();
    });
});
