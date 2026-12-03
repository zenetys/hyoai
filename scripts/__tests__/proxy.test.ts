import { createServer, type IncomingMessage, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { allowOrigin, corsHeaders, createProxy, parseArgs } from "../proxy.mjs";

const ORIGIN = "https://hyoai.example.com";

interface Answer {
    status: number;
    headers: IncomingMessage["headers"];
    chunks: { at: number; text: string }[];
    body: string;
}

// What the fake upstream saw of the last request.
const seen: { auth?: string; origin?: string; body: string; closed: boolean } = {
    body: "",
    closed: false,
};

/**
 * Listen on a free loopback port.
 *
 * @param server - Node http server
 * @returns The port it listens on
 */
function listen(server: Server): Promise<number> {
    return new Promise((resolve) =>
        server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)),
    );
}

/**
 * Send one request and collect the answer with the arrival time of each chunk.
 *
 * @param port - Port of the proxy
 * @param options - Method, path, headers and body
 * @returns Status, headers, chunks with timestamps and the whole body
 */
function call(
    port: number,
    options: { method?: string; path?: string; headers?: Record<string, string>; body?: string },
): Promise<Answer> {
    return new Promise((resolve, reject) => {
        const start = Date.now();
        const req = request(
            {
                host: "127.0.0.1",
                port,
                method: options.method ?? "GET",
                path: options.path ?? "/",
                headers: options.headers,
            },
            (res) => {
                const chunks: Answer["chunks"] = [];
                res.on("data", (chunk) =>
                    chunks.push({ at: Date.now() - start, text: chunk.toString() }),
                );
                res.on("end", () =>
                    resolve({
                        status: res.statusCode ?? 0,
                        headers: res.headers,
                        chunks,
                        body: chunks.map((chunk) => chunk.text).join(""),
                    }),
                );
            },
        );
        req.on("error", reject);
        req.end(options.body);
    });
}

// Fake OpenAI-compatible server: a model list, and a stream of 3 chunks 50 ms apart.
const upstream = createServer((req, res) => {
    seen.auth = req.headers.authorization;
    seen.origin = req.headers.origin;
    if (req.url === "/v1/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "fake" }] }));
        return;
    }
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
        seen.body = raw;
        res.writeHead(200, { "content-type": "text/event-stream" });
        let count = 0;
        const timer = setInterval(() => {
            count++;
            res.write(`data: {"n":${count}}\n\n`);
            if (count === 3 && !JSON.parse(raw).slow) {
                clearInterval(timer);
                res.end();
            }
        }, 50);
        res.on("close", () => {
            clearInterval(timer);
            seen.closed = true;
        });
    });
});

let proxy: Server;
let proxyPort: number;
let upstreamPort: number;

beforeAll(async () => {
    upstreamPort = await listen(upstream);
    proxy = createProxy({ target: `http://127.0.0.1:${upstreamPort}/`, origins: [ORIGIN] });
    proxyPort = await listen(proxy);
});

afterAll(() => {
    proxy.closeAllConnections();
    upstream.closeAllConnections();
    proxy.close();
    upstream.close();
});

describe("parseArgs", () => {
    it("reads the target, the port, the host and every origin", () => {
        expect(
            parseArgs([
                "--target",
                "http://lan:8080",
                "--port",
                "9000",
                "--origin",
                "a",
                "--origin",
                "b",
            ]),
        ).toEqual({
            target: "http://lan:8080",
            port: 9000,
            host: "127.0.0.1",
            origins: ["a", "b"],
        });
    });
});

describe("allowOrigin", () => {
    it("allows every origin when none is listed, and only the listed ones otherwise", () => {
        expect(allowOrigin("https://x.test", [])).toBe("*");
        expect(allowOrigin(ORIGIN, [ORIGIN])).toBe(ORIGIN);
        expect(allowOrigin("https://evil.test", [ORIGIN])).toBeNull();
        expect(allowOrigin(undefined, [ORIGIN])).toBeNull();
    });
});

describe("corsHeaders", () => {
    it("adds the private network permission only when the preflight asks for it", () => {
        const base = { origin: ORIGIN, "access-control-request-headers": "authorization" };
        const plain = corsHeaders({ headers: base }, [], true);
        expect(plain["access-control-allow-private-network"]).toBeUndefined();
        const asked = corsHeaders(
            { headers: { ...base, "access-control-request-private-network": "true" } },
            [],
            true,
        );
        expect(asked["access-control-allow-private-network"]).toBe("true");
    });
});

describe("proxy", () => {
    it("answers the preflight itself and refuses an unlisted origin", async () => {
        seen.auth = undefined;
        const ok = await call(proxyPort, {
            method: "OPTIONS",
            path: "/v1/chat/completions",
            headers: {
                origin: ORIGIN,
                "access-control-request-headers": "authorization,content-type",
            },
        });
        expect(ok.status).toBe(204);
        expect(ok.headers["access-control-allow-origin"]).toBe(ORIGIN);
        expect(ok.headers["access-control-allow-headers"]).toBe("authorization,content-type");
        expect(seen.auth).toBeUndefined();
        const refused = await call(proxyPort, {
            method: "OPTIONS",
            headers: { origin: "https://evil.example" },
        });
        expect(refused.status).toBe(403);
        expect(refused.headers["access-control-allow-origin"]).toBeUndefined();
    });

    it("forwards the key and hides the page origin from the server", async () => {
        const answer = await call(proxyPort, {
            path: "/v1/models",
            headers: { origin: ORIGIN, authorization: "Bearer sk-test" },
        });
        expect(answer.status).toBe(200);
        expect(answer.headers["access-control-allow-origin"]).toBe(ORIGIN);
        expect(JSON.parse(answer.body)).toEqual({ data: [{ id: "fake" }] });
        expect(seen.auth).toBe("Bearer sk-test");
        expect(seen.origin).toBeUndefined();
    });

    it("streams the answer chunk by chunk and keeps the body as sent", async () => {
        const payload = JSON.stringify({ stream: true, note: "é€" });
        const answer = await call(proxyPort, {
            method: "POST",
            path: "/v1/chat/completions",
            headers: { origin: ORIGIN, "content-type": "application/json" },
            body: payload,
        });
        expect(answer.headers["content-type"]).toBe("text/event-stream");
        expect(seen.body).toBe(payload);
        expect(answer.chunks.length).toBeGreaterThanOrEqual(3);
        const span = answer.chunks[answer.chunks.length - 1].at - answer.chunks[0].at;
        expect(span).toBeGreaterThanOrEqual(60);
    });

    it("stops the upstream when the page stops reading", async () => {
        seen.closed = false;
        await new Promise<void>((resolve, reject) => {
            const req = request(
                {
                    host: "127.0.0.1",
                    port: proxyPort,
                    method: "POST",
                    path: "/v1/chat/completions",
                    headers: { origin: ORIGIN },
                },
                (res) =>
                    res.once("data", () => {
                        req.destroy();
                        resolve();
                    }),
            );
            req.on("error", () => {});
            req.end(JSON.stringify({ slow: true }));
            setTimeout(() => reject(new Error("no first chunk")), 3000);
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(seen.closed).toBe(true);
    });

    it("answers a readable 502, readable by the page, when the server is down", async () => {
        const dead = createServer();
        const deadPort = await listen(dead);
        await new Promise((resolve) => dead.close(resolve));
        const down = createProxy({ target: `http://127.0.0.1:${deadPort}`, origins: [ORIGIN] });
        const port = await listen(down);
        const answer = await call(port, { path: "/v1/models", headers: { origin: ORIGIN } });
        down.close();
        expect(answer.status).toBe(502);
        expect(answer.headers["access-control-allow-origin"]).toBe(ORIGIN);
        expect(JSON.parse(answer.body).error.message).toMatch(/ECONNREFUSED/);
    });
});
