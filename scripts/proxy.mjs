/**
 * Local forwarding proxy for HYOAI. An https page cannot call a plain http LLM (mixed content),
 * and that LLM rarely sends CORS headers. This proxy listens on the loopback, which browsers treat
 * as a secure context, forwards every request to the target and adds the CORS headers.
 *
 * Run: `node scripts/proxy.mjs --target http://192.168.1.50:8080 [--port 8787] [--origin <url>]`
 * The file has no dependency: it also runs on its own, downloaded from the repository.
 *
 * Then use `http://127.0.0.1:8787/v1` as the `baseUrl` of the model. `--origin` can be repeated
 * to allow only the listed page origins (default: any origin, `*`). The proxy never reads or
 * changes the body, nor the Authorization header, and streams the answer chunk by chunk.
 */
import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { relative } from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_PORT = 8787;
const PREFLIGHT_MAX_AGE = "86400";
const ALLOWED_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";

// Headers that describe one hop only and must not be copied to the other side
const HOP_BY_HOP = new Set([
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
]);

/**
 * Read the command line.
 *
 * @param argv - Arguments after the script name
 * @returns {{ target: string, port: number, host: string, origins: string[] }} The options
 */
export function parseArgs(argv) {
    const options = { target: "", port: DEFAULT_PORT, host: "127.0.0.1", origins: [] };
    for (let i = 0; i < argv.length; i++) {
        const value = argv[i + 1];
        if (argv[i] === "--target") options.target = value;
        else if (argv[i] === "--port") options.port = Number(value);
        else if (argv[i] === "--host") options.host = value;
        else if (argv[i] === "--origin") options.origins.push(value);
        else continue;
        i++;
    }
    return options;
}

/**
 * Pick the value of Access-Control-Allow-Origin for a request.
 *
 * @param origin - Origin header of the request, if any
 * @param origins - Allowed origins, empty to allow every origin
 * @returns The value to send, or null when the origin is not allowed
 */
export function allowOrigin(origin, origins) {
    if (origins.length === 0) return "*";
    return origin && origins.includes(origin) ? origin : null;
}

/**
 * Build the CORS headers of an answer.
 *
 * @param req - Incoming request
 * @param origins - Allowed origins, empty to allow every origin
 * @param preflight - Whether the request is a preflight, which adds the permission headers
 * @returns {Record<string, string>} Header map, empty when the origin is not allowed
 */
export function corsHeaders(req, origins, preflight) {
    const allowed = allowOrigin(req.headers.origin, origins);
    if (!allowed) return {};
    const headers = { "access-control-allow-origin": allowed };
    if (allowed !== "*") headers.vary = "Origin";
    if (preflight) {
        headers["access-control-allow-methods"] = ALLOWED_METHODS;
        headers["access-control-allow-headers"] =
            req.headers["access-control-request-headers"] || "*";
        headers["access-control-max-age"] = PREFLIGHT_MAX_AGE;
        if (req.headers["access-control-request-private-network"] === "true") {
            headers["access-control-allow-private-network"] = "true";
        }
    } else {
        headers["access-control-expose-headers"] = "*";
    }
    return headers;
}

/**
 * Answer with a small JSON error, readable in the browser and in the HYOAI error banner.
 *
 * @param res - Server response
 * @param status - HTTP status
 * @param message - Reason shown to the reader
 * @param cors - CORS headers to add so that the page can read the error
 */
function sendError(res, status, message, cors) {
    if (res.headersSent) {
        res.destroy();
        return;
    }
    const body = JSON.stringify({ error: { message, type: "proxy_error", code: status } });
    res.writeHead(status, { ...cors, "content-type": "application/json" });
    res.end(body);
}

/**
 * Create the proxy server.
 *
 * @param {{ target: string, origins?: string[] }} options - Target base URL and allowed origins
 * @returns The Node http server, not yet listening
 */
export function createProxy({ target, origins = [] }) {
    const base = new URL(target);
    const send = base.protocol === "https:" ? httpsRequest : httpRequest;
    const basePath = base.pathname.replace(/\/+$/, "");

    return createServer((req, res) => {
        if (req.method === "OPTIONS") {
            const cors = corsHeaders(req, origins, true);
            res.writeHead(Object.keys(cors).length > 0 ? 204 : 403, {
                ...cors,
                "content-length": 0,
            });
            res.end();
            return;
        }

        const cors = corsHeaders(req, origins, false);
        const headers = {};
        for (const [name, value] of Object.entries(req.headers)) {
            if (!HOP_BY_HOP.has(name) && name !== "host") headers[name] = value;
        }
        // The upstream must not see the page origin, many servers reject unknown origins
        delete headers.origin;
        delete headers.referer;
        headers.host = base.host;

        const upstream = send(
            {
                protocol: base.protocol,
                hostname: base.hostname,
                port: base.port,
                method: req.method,
                path: basePath + req.url,
                headers,
            },
            (upstreamRes) => {
                const out = { ...cors };
                for (const [name, value] of Object.entries(upstreamRes.headers)) {
                    const lower = name.toLowerCase();
                    // Never let the upstream override the origin decision of the proxy
                    if (!HOP_BY_HOP.has(lower) && !lower.startsWith("access-control-")) {
                        out[lower] = value;
                    }
                }
                res.writeHead(upstreamRes.statusCode ?? 502, out);
                res.flushHeaders();
                upstreamRes.on("data", (chunk) => res.write(chunk));
                upstreamRes.on("end", () => res.end());
                upstreamRes.on("error", () => res.destroy());
            },
        );

        upstream.on("error", (err) => {
            sendError(res, 502, `Cannot reach ${base.origin}: ${err.code ?? err.message}`, cors);
        });
        // The reader stopped the answer: stop the generation upstream too
        res.on("close", () => {
            if (!res.writableEnded) upstream.destroy();
        });
        req.pipe(upstream);
    });
}

/**
 * Start the proxy from the command line.
 */
function main() {
    const options = parseArgs(process.argv.slice(2));
    if (!options.target || !Number.isInteger(options.port)) {
        // The path as the person typed it, so the usage fits a copy run from any folder
        const script = relative(process.cwd(), process.argv[1] ?? "proxy.mjs");
        console.error(
            `Usage: node ${script} --target http://host:port [--port 8787] [--origin url]`,
        );
        process.exit(1);
    }
    createProxy(options).listen(options.port, options.host, () => {
        console.log(`Proxy http://${options.host}:${options.port} -> ${options.target}`);
        if (options.origins.length === 0) {
            console.warn("No --origin given: any web page of this browser can use the proxy.");
        }
    });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
