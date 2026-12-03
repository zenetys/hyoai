/**
 * Where a request goes, relative to the page that sends it.
 *
 * @param crossOrigin - The server is on another origin, so the browser enforces CORS
 * @param localNetwork - The page is public and the server is on a local address
 * @param mixedContent - The page is https and the server is plain http outside the loopback
 */
export interface RequestTarget {
    crossOrigin: boolean;
    localNetwork: boolean;
    mixedContent: boolean;
}

/**
 * Tell whether a host is a loopback or private address, where a public page needs permission to go.
 *
 * @param hostname - Host of a URL, with the brackets of an IPv6 address allowed
 * @returns Whether the host is local
 */
function isLocalHost(hostname: string): boolean {
    const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
    if (host === "::1" || /^f[cd][0-9a-f]{2}:/.test(host) || host.startsWith("fe80:")) return true;
    const octets = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
    if (!octets) return false;
    const [a, b] = [Number(octets[1]), Number(octets[2])];
    return (
        a === 10 ||
        a === 127 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168)
    );
}

/**
 * Tell whether a host is the loopback of the machine, which a browser treats as secure over http.
 *
 * @param hostname - Host of a URL, with the brackets of an IPv6 address allowed
 * @returns Whether the host is loopback
 */
function isLoopbackHost(hostname: string): boolean {
    const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return (
        host === "localhost" ||
        host.endsWith(".localhost") ||
        host === "::1" ||
        /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
    );
}

/**
 * Compare a server address with the page that talks to it.
 *
 * @param url - Resolved address of the server
 * @param page - Address of the page
 * @returns Whether CORS, the local network permission and mixed content can come into play
 */
export function describeTarget(url: URL, page: URL): RequestTarget {
    return {
        crossOrigin: url.origin !== page.origin,
        localNetwork: isLocalHost(url.hostname) && !isLocalHost(page.hostname),
        mixedContent:
            page.protocol === "https:" && url.protocol === "http:" && !isLoopbackHost(url.hostname),
    };
}

/**
 * Tell whether a browser would block a request to an address as mixed content: a plain http
 * address, outside the loopback, reached from an https page. A relative address resolves against
 * the page, so it takes the page's scheme and never counts. An unparsable address (a field half
 * typed) does not count either, nor does a call outside a browser.
 *
 * @param target - Absolute or relative address of the request
 * @param page - Page that sends it, the current one by default
 * @returns Whether the request would be blocked
 */
export function isMixedContent(
    target: string,
    page: URL | null = typeof window === "undefined" ? null : new URL(window.location.href),
): boolean {
    if (!page) return false;
    try {
        return describeTarget(new URL(target, page), page).mixedContent;
    } catch {
        return false;
    }
}
