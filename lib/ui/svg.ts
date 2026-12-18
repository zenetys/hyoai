const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

// What an SVG fence starts with: an optional XML prolog and comments, then the root element
const SVG_START = /^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i;

// A default namespace declared on the root element, as opposed to a prefixed one such as xmlns:xlink
const HAS_NAMESPACE = /<svg[^>]*\sxmlns\s*=/i;

/**
 * The part of a parsed root element that the check needs.
 */
export interface ParsedRoot {
    nodeName: string;
    namespaceURI: string | null;
}

/**
 * Parse markup as an XML document and give its root element, which is a
 * parsererror element when the text is not well-formed.
 *
 * @param markup - The text to parse
 * @returns The root element of the parsed document
 */
function parseRoot(markup: string): ParsedRoot {
    return new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;
}

/**
 * Check that a fence holds a complete SVG document and make it loadable as an image.
 *
 * Models often leave out the namespace, which makes the browser refuse to draw the
 * file, so it is added. A source that is still streaming, or malformed, does not parse.
 *
 * @param source - SVG markup from the code fence
 * @param parse - Gives the root element of some markup, replaced in tests that have no DOM
 * @returns The markup ready to be loaded, or null when it is not a valid SVG
 */
export function toImageSvg(source: string, parse: (markup: string) => ParsedRoot = parseRoot) {
    const markup = source.trim();

    if (!SVG_START.test(markup)) return null;

    const withNamespace = HAS_NAMESPACE.test(markup)
        ? markup
        : markup.replace(/<svg/i, `<svg xmlns="${SVG_NAMESPACE}"`);
    const root = parse(withNamespace);

    if (root.nodeName !== "svg" || root.namespaceURI !== SVG_NAMESPACE) return null;

    return withNamespace;
}

/**
 * Tell whether a code fence holds an SVG drawing, whatever language the model gave it.
 *
 * A fence labeled svg always does. Models also write their drawings in xml or html
 * fences, so any other fence counts when its whole content is one valid SVG document;
 * a fragment or malformed markup stays an ordinary code block.
 *
 * @param language - Language of the fence, empty when it has none
 * @param source - Text of the fence
 * @param parse - Gives the root element of some markup, replaced in tests that have no DOM
 * @returns True when the fence is to be offered as a drawing
 */
export function isSvgFence(
    language: string,
    source: string,
    parse: (markup: string) => ParsedRoot = parseRoot,
) {
    return language === "svg" || toImageSvg(source, parse) !== null;
}
