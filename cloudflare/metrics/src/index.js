import { DurableObject } from "cloudflare:workers";

const allowedOrigins = new Set([
    "https://leozdd7store.com",
    "https://www.leozdd7store.com",
    "https://iyofacus4.github.io"
]);
const onlineWindowMs = 75_000;

export default {
    async fetch(request, env) {
        const origin = request.headers.get("Origin");
        if (request.method === "OPTIONS") {
            if (!allowedOrigins.has(origin)) {
                return new Response(null, { status: 403 });
            }

            return new Response(null, {
                headers: {
                    ...corsHeaders(origin),
                    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
                    "Access-Control-Allow-Headers": "Content-Type",
                    "Access-Control-Max-Age": "86400"
                }
            });
        }

        const url = new URL(request.url);
        if (url.pathname === "/api/health" && request.method === "GET") {
            return jsonResponse({ ok: true }, 200, origin);
        }

        if (!allowedOrigins.has(origin)) {
            return jsonResponse({ error: "Origin not allowed." }, 403);
        }

        if (request.method !== "POST" || !["/api/visit", "/api/heartbeat"].includes(url.pathname)) {
            return jsonResponse({ error: "Route not found." }, 404, origin);
        }

        const sessionId = await readSessionId(request);
        if (!sessionId) {
            return jsonResponse({ error: "A valid browser session is required." }, 400, origin);
        }

        const address = request.headers.get("CF-Connecting-IP");
        if (!address) {
            return jsonResponse({ error: "Visitor address is unavailable." }, 400, origin);
        }

        const instance = env.METRICS.get(env.METRICS.idFromName("global"));
        const result = await instance.fetch(new Request(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "CF-Connecting-IP": address,
                "X-Visitor-Session": sessionId,
                "X-Metric-Type": url.pathname.endsWith("/visit") ? "visit" : "heartbeat"
            }
        }));
        return jsonResponse(await result.json(), result.status, origin);
    }
};

export class Metrics extends DurableObject {
    saltPromise;

    async fetch(request) {
        const address = request.headers.get("CF-Connecting-IP");
        const sessionId = request.headers.get("X-Visitor-Session");
        const metricType = request.headers.get("X-Metric-Type");
        if (!address || !sessionId || !["visit", "heartbeat"].includes(metricType)) {
            return jsonResponse({ error: "Invalid metrics request." }, 400);
        }

        const visitorHash = await hashAddress(address, await this.getPrivacySalt());
        const timestamp = Date.now();
        let totalVisits = 0;
        let onlineNow = 0;

        await this.ctx.storage.transaction(async transaction => {
            totalVisits = (await transaction.get("totalVisits")) ?? 0;
            if (metricType === "visit" && !(await transaction.get(`visitor:${visitorHash}`))) {
                totalVisits += 1;
                await transaction.put(`visitor:${visitorHash}`, true);
                await transaction.put("totalVisits", totalVisits);
            }

            await transaction.put(`online:${sessionId}`, timestamp);
            const activeSessions = await transaction.list({ prefix: "online:" });
            for (const [key, lastSeen] of activeSessions) {
                if (timestamp - lastSeen > onlineWindowMs) {
                    await transaction.delete(key);
                } else {
                    onlineNow += 1;
                }
            }
        });

        return jsonResponse({ totalVisits, onlineNow }, 200);
    }

    async getPrivacySalt() {
        if (!this.saltPromise) {
            this.saltPromise = (async () => {
                let salt = await this.ctx.storage.get("privacySalt");
                if (!salt) {
                    const bytes = crypto.getRandomValues(new Uint8Array(32));
                    salt = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
                    await this.ctx.storage.put("privacySalt", salt);
                }
                return salt;
            })();
        }
        return this.saltPromise;
    }
}

async function readSessionId(request) {
    try {
        const body = await request.json();
        return typeof body.sessionId === "string"
            && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.sessionId)
            ? body.sessionId
            : null;
    } catch {
        return null;
    }
}

async function hashAddress(address, salt) {
    const bytes = new TextEncoder().encode(`${salt}:${address}`);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}

function corsHeaders(origin) {
    return {
        "Access-Control-Allow-Origin": origin,
        "Vary": "Origin"
    };
}

function jsonResponse(data, status, origin) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            ...(origin && allowedOrigins.has(origin) ? corsHeaders(origin) : {})
        }
    });
}
