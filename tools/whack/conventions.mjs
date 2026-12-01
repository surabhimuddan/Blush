// The wHACKiest commit convention, shared by the hooks, the CLI and the README generator.

export const TYPES = {
  whack: { purpose: "New features", verb: "add" },
  unbreak: { purpose: "Bug fixes", verb: "fix" },
  polish: { purpose: "UI/UX improvements", verb: "refine" },
  brainwave: { purpose: "AI/ML implementations", verb: "implement" },
  experiment: { purpose: "Experiments and prototypes", verb: "try" },
  blueprint: { purpose: "Architecture and refactoring", verb: "restructure" },
  scribble: { purpose: "Documentation", verb: "update" },
  tune: { purpose: "Performance improvements", verb: "speed up" },
  checkpoint: { purpose: "Testing and validation", verb: "cover" },
};

export const TYPE_NAMES = Object.keys(TYPES);

// "<prefix>: <description>", optionally with an empty line and a body after it.
export const HEADER = new RegExp(`^(${TYPE_NAMES.join("|")}): \\S.*$`);

// Messages Git writes itself; they are accepted as they are.
export const GIT_GENERATED = /^(Merge |Revert "|fixup! |squash! |amend! |Initial commit$)/;

export function parseHeader(line) {
  const match = /^([a-z]+): (.+)$/.exec(String(line || "").trim());
  if (!match || !TYPES[match[1]]) return null;
  return { type: match[1], description: match[2] };
}
