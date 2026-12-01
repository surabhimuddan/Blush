
import http from "node:http";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const HOST = "127.0.0.1";
const PORT = 8787;

const STORE_FILE = fileURLToPath(
    new URL("./.mock-store.json", import.meta.url)
);

const SHOP_FILE = fileURLToPath(
    new URL("../fixtures/store.html", import.meta.url)
);

// 1. Persistent storage

function emptyStore() {
    return {
        routes: {},
        completedRuns: {},
        planningCalls: {}
    };
}

function loadStore() {
    if (!fs.existsSync(STORE_FILE)) {
        return emptyStore();
    }

    return JSON.parse(fs.readFileSync(STORE_FILE, "utf8"));
}

let store = loadStore();

function saveStore() {
    fs.writeFileSync(
        STORE_FILE + ".tmp",
        JSON.stringify(store, null, 2)
    );

    fs.renameSync(STORE_FILE + ".tmp", STORE_FILE);
}

saveStore();

// 2. Helper functions

function sendJSON(res, status, data) {
    res.writeHead(status, {
        "Content-Type": "application/json"
    });

    res.end(JSON.stringify(data));
}

async function readBody(req) {
    let body = "";

    for await (const chunk of req) {
        body += chunk;

        if (Buffer.byteLength(body) > 100000) {
            throw new Error("Request too large");
        }
    }

    return JSON.parse(body || "{}");
}

function routeKey(site, task, start) {
    return `ROUTE#${site}#${task}#${start.state}`;
}

function validTask(data) {
    return (
        data.site === "127.0.0.1:8787" &&
        data.task === "find_returns"
    ) || (
        data.site === "github.com" &&
        data.task === "github_create_repo"
    );
}

function validRunId(id) {
    return typeof id === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function validStart(data) {
    return (
        data.task === "find_returns" &&
        data.start?.state === "store_home"
    ) || (
        data.task === "github_create_repo" &&
        data.start?.state === "github_home"
    );
}

function planningCount(runId) {
    return store.planningCalls[runId] || 0;
}

// 3. HTTP server

const server = http.createServer(async (req, res) => {
    const endpoint = req.url;
    const method = req.method;

    try {

        // GET /health

        if (method === "GET" && endpoint === "/health") {
            return sendJSON(res, 200, {
                ok: true
            });
        }

        // GET /shop

        if (method === "GET" && endpoint === "/shop") {
            if (!fs.existsSync(SHOP_FILE)) {
                return sendJSON(res, 404, {
                    error: "Shop fixture not created yet"
                });
            }

            res.writeHead(200, {
                "Content-Type": "text/html; charset=utf-8"
            });

            return res.end(fs.readFileSync(SHOP_FILE));
        }

        // Only POST is accepted below

        if (method !== "POST") {
            return sendJSON(res, 404, {
                error: "Unknown endpoint"
            });
        }

        const data = await readBody(req);

        // POST /reset

        if (endpoint === "/reset") {
            if (req.headers.origin) {
                return sendJSON(res, 403, {
                    error: "Reset is terminal-only"
                });
            }

            store = emptyStore();
            saveStore();

            console.log("[MOCK] Store reset");

            return sendJSON(res, 200, {
                ok: true
            });
        }

        // POST /voice

        if (endpoint === "/voice") {
            return sendJSON(res, 502, {
                error: "Voice unavailable in mock mode"
            });
        }

        // Validate supported tasks

        if (!validTask(data)) {
            return sendJSON(res, 400, {
                error: "Unsupported site or task"
            });
        }

        // POST /path

        if (endpoint === "/path") {
            if (!validStart(data)) {
                return sendJSON(res, 400, {
                    error: "Invalid start state"
                });
            }

            const key = routeKey(
                data.site,
                data.task,
                data.start
            );

            const route = store.routes[key] || null;

            console.log(
                route
                    ? "[MOCK] Saved route found"
                    : "[MOCK] No saved route"
            );

            return sendJSON(res, 200, {
                route,
                verifiedRuns: route?.verifiedRuns || 0,
                planningCalls: 0
            });
        }

        // POST /next

        if (endpoint === "/next") {
            const {
                runId,
                controls,
                allowedChecks
            } = data;

            if (
                !validRunId(runId) ||
                !Array.isArray(controls) ||
                controls.length > 200 ||
                !Array.isArray(allowedChecks)
            ) {
                return sendJSON(res, 400, {
                    error: "Invalid planning request"
                });
            }

            if (data.task !== "find_returns") {
                return sendJSON(res, 400, {
                    error: "GitHub planner not implemented in mock yet"
                });
            }

            if (!allowedChecks.includes("policy_visible")) {
                return sendJSON(res, 400, {
                    error: "Required check is not allowed"
                });
            }

            // Count each actual mock planning invocation

            store.planningCalls[runId] =
                planningCount(runId) + 1;

            const matches = controls.filter(control =>
                typeof control.id === "string" &&
                typeof control.label === "string" &&
                /returns?/i.test(control.label)
            );

            const target = matches.length === 1
                ? matches[0]
                : null;

            saveStore();

            console.log(
                `[MOCK] Run ${runId}: planning calls = ${planningCount(runId)}`
            );

            if (!target) {
                return sendJSON(res, 200, {
                    targetId: null,
                    hint: "I couldn't identify the Returns control.",
                    check: null,
                    source: "planner",
                    planningCalls: planningCount(runId)
                });
            }

            return sendJSON(res, 200, {
                targetId: target.id,
                hint: "Open Returns.",
                check: "policy_visible",
                source: "planner",
                planningCalls: planningCount(runId)
            });
        }

        // POST /complete

        if (endpoint === "/complete") {
            const {
                runId,
                site,
                task,
                start,
                steps
            } = data;

            if (
                !validRunId(runId) ||
                !validStart(data) ||
                !Array.isArray(steps) ||
                steps.length === 0 ||
                steps.length > 20
            ) {
                return sendJSON(res, 400, {
                    error: "Invalid completion request"
                });
            }

            if (task !== "find_returns") {
                return sendJSON(res, 400, {
                    error: "GitHub completion not supported in mock yet"
                });
            }

            const key = routeKey(site, task, start);

            // Prevent duplicate completion counts

            if (store.completedRuns[runId]) {
                if (store.completedRuns[runId] !== key) {
                    return sendJSON(res, 409, {
                        error: "Run ID belongs to another route"
                    });
                }

                return sendJSON(res, 200, {
                    recorded: false,
                    verifiedRuns: store.routes[key].verifiedRuns,
                    planningCalls: planningCount(runId)
                });
            }

            // Validate the supported shop route

            if (
                steps.length !== 1 ||
                steps[0].check !== "policy_visible" ||
                steps[0].target?.role !== "link" ||
                steps[0].target?.label !== "Returns"
            ) {
                return sendJSON(res, 400, {
                    error: "Invalid shop route"
                });
            }

            // Store semantic information only

            const cleanSteps = [{
                order: 1,
                target: {
                    role: "link",
                    label: "Returns",
                    nearbyHeading: "Store navigation",
                    context: "Primary store navigation"
                },
                hint: "Open Returns.",
                check: "policy_visible"
            }];

            const existing = store.routes[key];

            if (
                existing &&
                JSON.stringify(existing.steps) !==
                JSON.stringify(cleanSteps)
            ) {
                return sendJSON(res, 409, {
                    error: "Route conflict"
                });
            }

            if (existing) {
                existing.verifiedRuns += 1;
            } else {
                store.routes[key] = {
                    version: 1,
                    site,
                    task,
                    start: {
                        state: "store_home",
                        urlPattern: "/shop",
                        pageTitle: "Demo shop",
                        heading: "Demo shop"
                    },
                    steps: cleanSteps,
                    verifiedRuns: 1
                };
            }

            store.completedRuns[runId] = key;

            saveStore();

            const verifiedRuns =
                store.routes[key].verifiedRuns;

            console.log(
                `[MOCK] Route saved. Verified runs: ${verifiedRuns}`
            );

            return sendJSON(res, 200, {
                recorded: true,
                verifiedRuns,
                planningCalls: planningCount(runId)
            });
        }

        return sendJSON(res, 404, {
            error: "Unknown endpoint"
        });

    } catch (error) {
        if (
            error instanceof SyntaxError ||
            error.message === "Request too large"
        ) {
            return sendJSON(res, 400, {
                error: "Invalid request body"
            });
        }

        console.error("[MOCK] Internal server error");

        return sendJSON(res, 500, {
            error: "Internal server error"
        });
    }
});

server.listen(PORT, HOST, () => {
    console.log("--------------------------------");
    console.log("KoiPilot Mock Backend");
    console.log(`Server: http://${HOST}:${PORT}`);
    console.log("Mode: MOCK");
    console.log("--------------------------------");
});
