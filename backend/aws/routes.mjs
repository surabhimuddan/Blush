import { randomUUID } from "node:crypto";
import { cleanGuidanceSteps, guidanceKey } from "./guidance.mjs";
import {
  DynamoDBDocumentClient,
  GetCommand,
  UpdateCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";

const client = DynamoDBDocumentClient.from(
  new DynamoDBClient({
    region: process.env.AWS_REGION || "ap-south-1",
  })
);

const TABLE = process.env.ROUTES_TABLE;

export async function reserveProviderCall(provider, configuredLimit) {
  const limit = Number(configuredLimit ?? 0);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return false;

  try {
    await client.send(new UpdateCommand({
      TableName: TABLE,
      // One budget per day (UTC): the limit protects credits without locking the demo forever.
      Key: { PK: "BUDGET#" + provider + "#" + new Date().toISOString().slice(0, 10), SK: "CALLS" },
      UpdateExpression: "ADD attempts :one",
      ConditionExpression: "attribute_not_exists(attempts) OR attempts < :limit",
      ExpressionAttributeValues: { ":one": 1, ":limit": limit },
    }));
    return true;
  } catch (error) {
    if (error.name === "ConditionalCheckFailedException") return false;
    throw error;
  }
}

export function reserveBedrockCall() {
  return reserveProviderCall("BEDROCK", process.env.BEDROCK_CALL_LIMIT);
}

const SITE = "127.0.0.1:8787";
const TASK = "find_returns";
const STATE = "store_home";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validRunId(value) {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function routeKey(site, task, state) {
  return `ROUTE#${site}#${task}#${state}`;
}

function runKey(runId) {
  return `RUN#${runId}`;
}

function isValidBase(body) {
  return (
    body &&
    body.site === SITE &&
    body.task === TASK &&
    body.start &&
    body.start.state === STATE
  );
}

function isValidCompletion(body) {
  if (!isValidBase(body) || !validRunId(body.runId)) {
    return false;
  }

  if (!Array.isArray(body.steps) || body.steps.length !== 1) {
    return false;
  }

  const step = body.steps[0];

  return (
    step &&
    step.order === 1 &&
    step.check === "policy_visible" &&
    step.target &&
    step.target.role === "link" &&
    typeof step.target.label === "string" &&
    step.target.label.trim().toLowerCase() === "returns"
  );
}

function makeRoute() {
  return {
    version: 1,
    site: SITE,
    task: TASK,
    start: {
      state: STATE,
      urlPattern: "/shop",
      pageTitle: "Demo shop",
      heading: "Demo shop",
    },
    steps: [
      {
        order: 1,
        target: {
          role: "link",
          label: "Returns",
        },
        hint: "Open the store's return policy.",
        check: "policy_visible",
      },
    ],
  };
}

function sameRoute(existing, candidate) {
  if (!existing || !candidate) {
    return false;
  }

  return (
    existing.version === candidate.version &&
    existing.site === candidate.site &&
    existing.task === candidate.task &&
    existing.start?.state === candidate.start?.state &&
    existing.start?.urlPattern === candidate.start?.urlPattern &&
    existing.start?.pageTitle === candidate.start?.pageTitle &&
    existing.start?.heading === candidate.start?.heading &&
    JSON.stringify(existing.steps) === JSON.stringify(candidate.steps)
  );
}

async function getItem(PK, SK) {
  const result = await client.send(
    new GetCommand({
      TableName: TABLE,
      Key: { PK, SK },
      ConsistentRead: true,
    })
  );

  return result.Item ?? null;
}

async function getStats(PK) {
  const item = await getItem(PK, "STATS");

  return {
    verifiedRuns: Number(item?.verifiedRuns ?? 0),
    planningCalls: Number(item?.planningCalls ?? 0),
  };
}

export async function countPlannerCall(runId, statsKey = routeKey(SITE, TASK, STATE)) {
  if (!TABLE || !validRunId(runId)) {
    throw new Error("Route storage is not configured");
  }

  await client.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName: TABLE,
            Key: {
              PK: runKey(runId),
              SK: "PLANNER",
            },
            UpdateExpression: "ADD planningCalls :one",
            ExpressionAttributeValues: {
              ":one": 1,
            },
          },
        },
        {
          Update: {
            TableName: TABLE,
            Key: {
              PK: statsKey,
              SK: "STATS",
            },
            UpdateExpression: "ADD planningCalls :one",
            ExpressionAttributeValues: {
              ":one": 1,
            },
          },
        },
      ],
    })
  );

  const plannerItem = await getItem(runKey(runId), "PLANNER");

  return Number(plannerItem?.planningCalls ?? 0);
}

function completionResponse(stats) {
  return {
    recorded: true,
    verifiedRuns: stats.verifiedRuns,
    planningCalls: stats.planningCalls,
  };
}

function isTransient(error) {
  return [
    "TransactionConflictException",
    "ProvisionedThroughputExceededException",
    "ThrottlingException",
    "InternalServerError",
  ].includes(error?.name);
}

async function recordCompletion(body) {
  const generalKey = guidanceKey(body);
  const key = generalKey ?? routeKey(SITE, TASK, STATE);
  const candidate = generalKey ? {
    version: 1, site: body.site, task: body.task,
    start: { state: body.start.state },
    steps: cleanGuidanceSteps(body.task, body.steps),
  } : makeRoute();
  const markerKey = runKey(body.runId);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const [existingRoute, existingMarker] = await Promise.all([
      getItem(key, "ROUTE"),
      getItem(markerKey, "COMPLETE"),
    ]);

    if (existingMarker) {
      if (existingMarker.routeKey !== key) {
        return {
          status: 409,
          body: {
            error: "Run already completed for another route",
          },
        };
      }

      const stats = await getStats(key);

      return {
        status: 200,
        body: completionResponse(stats),
      };
    }

    const changed = existingRoute && !sameRoute(existingRoute.route, candidate);
    if (changed && !generalKey) {
      return {
        status: 409,
        body: {
          error: "A conflicting route already exists",
        },
      };
    }

    const writes = [];

    if (!existingRoute || changed) {
      writes.push({
        Put: {
          TableName: TABLE,
          Item: {
            PK: key,
            SK: "ROUTE",
            route: candidate,
            revision: randomUUID(),
            createdAt: new Date().toISOString(),
          },
          ...(existingRoute
            ? {
                ConditionExpression: "#revision = :revision",
                ExpressionAttributeNames: { "#revision": "revision" },
                ExpressionAttributeValues: { ":revision": existingRoute.revision },
              }
            : { ConditionExpression: "attribute_not_exists(PK)" }),
        },
      });
    }

    writes.push({
      Put: {
        TableName: TABLE,
        Item: {
          PK: markerKey,
          SK: "COMPLETE",
          routeKey: key,
          completedAt: new Date().toISOString(),
        },
        ConditionExpression:
          "attribute_not_exists(PK) AND attribute_not_exists(SK)",
      },
    });

    writes.push({
      Update: {
        TableName: TABLE,
        Key: {
          PK: key,
          SK: "STATS",
        },
        UpdateExpression: "ADD verifiedRuns :one",
        ExpressionAttributeValues: {
          ":one": 1,
        },
      },
    });

    try {
      await client.send(
        new TransactWriteCommand({
          TransactItems: writes,
        })
      );

      const stats = await getStats(key);

      return {
        status: 200,
        body: completionResponse(stats),
      };
    } catch (error) {
      const markerAfterFailure = await getItem(
        markerKey,
        "COMPLETE"
      );

      if (markerAfterFailure) {
        if (markerAfterFailure.routeKey !== key) {
          return {
            status: 409,
            body: {
              error: "Run already completed for another route",
            },
          };
        }

        const stats = await getStats(key);

        return {
          status: 200,
          body: completionResponse(stats),
        };
      }

      if (error?.name === "TransactionCanceledException") {
        const routeAfterFailure = await getItem(key, "ROUTE");

        if (
          !generalKey && routeAfterFailure &&
          !sameRoute(routeAfterFailure.route, candidate)
        ) {
          return {
            status: 409,
            body: {
              error: "A conflicting route already exists",
            },
          };
        }

        if (attempt < 2) {
          continue;
        }
      }

      if (isTransient(error) && attempt < 2) {
        await new Promise((resolve) =>
          setTimeout(resolve, 100 * (attempt + 1))
        );
        continue;
      }

      throw error;
    }
  }

  throw new Error("Could not record completion after retries");
}

export async function handleRoutes(pathname, body) {
  if (!TABLE) {
    return {
      status: 503,
      body: {
        error: "Route storage is not configured",
      },
    };
  }

  if (pathname === "/path") {
    const generalKey = guidanceKey(body);
    if (!generalKey && !isValidBase(body)) {
      return {
        status: 400,
        body: {
          error: "Invalid route request",
        },
      };
    }

    const key = generalKey ?? routeKey(SITE, TASK, STATE);

    const [routeItem, stats] = await Promise.all([
      getItem(key, "ROUTE"),
      getStats(key),
    ]);

    return {
      status: 200,
      body: {
        route: routeItem?.route ?? null,
        verifiedRuns: stats.verifiedRuns,
        planningCalls: stats.planningCalls,
      },
    };
  }

  if (pathname === "/complete") {
    const generalKey = guidanceKey(body);
    if (generalKey
      ? !validRunId(body.runId) || !cleanGuidanceSteps(body.task, body.steps)
      : !isValidCompletion(body)) {
      return {
        status: 400,
        body: {
          error: "Invalid completion request",
        },
      };
    }

    return recordCompletion(body);
  }

  return {
    status: 404,
    body: {
      error: "Not found",
    },
  };
}
