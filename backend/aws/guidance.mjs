import { createHash } from "node:crypto";

const TASK_CHECKS = {
  custom: ["page_changed", "text_visible", "element_visible", "menu_open", "field_filled"],
  github_create_repo: ["menu_open", "name_field_visible", "name_available", "repo_created"],
};

export function allowedGuidanceChecks(task, requested) {
  return Array.isArray(requested) && Object.hasOwn(TASK_CHECKS, task)
    ? TASK_CHECKS[task].filter(check => requested.includes(check))
    : [];
}

export function boundedText(value, max) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function guidanceGoal(body) {
  if (body.task === "github_create_repo") return "Create a repository on GitHub";
  return boundedText(body.goal, 300);
}

export function guidanceKey(body, startState = body?.start?.state) {
  if (!body || !Object.hasOwn(TASK_CHECKS, body.task)) return null;
  const { site } = body;
  if (typeof site !== "string" || site.length > 253 ||
      typeof startState !== "string" || !startState || startState.length > 200) return null;
  try {
    if (new URL("https://" + site).host !== site || /[/@?#\\]/.test(site)) return null;
  } catch {
    return null;
  }
  if (body.task === "github_create_repo" && site !== "github.com") return null;
  const goal = guidanceGoal(body).normalize("NFKC").toLowerCase();
  if (!goal) return null;
  return "GUIDANCE#" + createHash("sha256")
    // "v2": routes saved before the planner fix are ignored, so no bad replay survives.
    .update(JSON.stringify(["v2", site, body.task, startState, goal])).digest("hex");
}

export function cleanTarget(target) {
  const role = boundedText(target?.role, 40);
  const label = boundedText(target?.label, 80);
  if (!role || !label) return null;
  return { role, label, nearbyHeading: boundedText(target.nearbyHeading, 60), context: boundedText(target.context, 60) };
}

export function cleanCheck(task, check, args) {
  if (!Object.hasOwn(TASK_CHECKS, task) || !TASK_CHECKS[task].includes(check)) return null;
  if (check === "text_visible") {
    const text = boundedText(args?.text, 80);
    return text ? { text } : null;
  }
  if (check === "element_visible" || check === "field_filled") {
    const role = boundedText(args?.role, 40).toLowerCase();
    const label = boundedText(args?.label, 80);
    return /^[a-z][a-z0-9-]*$/.test(role) && label ? { role, label } : null;
  }
  return {};
}

export function cleanGuidanceSteps(task, steps) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 20) return null;
  const result = [];
  for (const [index, step] of steps.entries()) {
    const target = cleanTarget(step?.target);
    const checkArgs = cleanCheck(task, step?.check, step?.checkArgs);
    if (!target || !checkArgs || step.order !== index + 1 ||
        step.isFinal !== (index === steps.length - 1)) return null;
    result.push({ order: step.order, target, hint: boundedText(step.hint, 160),
      check: step.check, checkArgs, isFinal: step.isFinal });
  }
  return result;
}
