import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import pkg from "../package.json";
import { HOST_FUNCTIONS } from "./fakeHost";

// The registry compares its version against what the LOADED component's
// manifest reports. If the manifest lags package.json, every upgrade
// "succeeds" but the upgrade-available chip never clears (project-planner
// 0.3.0 did this).
describe("manifest version source", () => {
  it("matches package.json exactly", () => {
    expect(manifest.version).toBe(pkg.version);
  });
});

// A host call whose capability the manifest does not request is not even
// imported by the component: it fails at runtime with "not available", which
// callers tend to swallow as a graceful degrade. Guard the capability list
// against the calls actually made in src/.
const SRC = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
);

const CAPABILITY_OF: Record<string, string | null> = {
  get_plugin_setting: "settings",
  store_put: "store",
  store_get: "store",
  exec: "exec",
  read_file: "files-read",
  caller_scope: null, // always allowed
  set_session_system_prompt: "sessions-write",
};

function calledHostFns(): Set<string> {
  const names = new Set<string>();
  for (const file of readdirSync(SRC)) {
    if (!file.endsWith(".ts")) continue;
    const src = readFileSync(path.join(SRC, file), "utf8");
    for (const m of src.matchAll(
      /hostCall\(\s*"(?:peckboard_)?([A-Za-z0-9_]+)"/g,
    )) {
      names.add(m[1]);
    }
  }
  return names;
}

describe("capabilities", () => {
  it("requests the capability of every host function the plugin calls", () => {
    const called = calledHostFns();
    expect([...called].sort()).toEqual([...HOST_FUNCTIONS].sort());
    for (const fn of called) {
      expect(fn in CAPABILITY_OF, `unmapped host function ${fn}`).toBe(true);
      const cap = CAPABILITY_OF[fn];
      if (cap !== null) expect(manifest.capabilities).toContain(cap);
    }
  });

  it("requests sessions-read for the session.message.before payload", () => {
    expect(manifest.hooks).toContain("session.message.before");
    expect(manifest.capabilities).toContain("sessions-read");
  });

  it("keeps the old call timeout as the deadline", () => {
    expect(manifest.deadline_secs).toBe(610);
    expect(manifest.concurrency).toBe(1);
  });
});
