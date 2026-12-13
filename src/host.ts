// The Peckboard host functions this plugin calls, through the component SDK.
// `hostCall` throws `HostError` on a denial (`denied: …`), a failed operation
// or an `{"error": …}` reply. Calls stay inside functions so the pure modules
// that import these helpers load under vitest (tests install fakes with
// `setHostFunctionsForTesting`).

import { hostCall } from "peckboard-plugin-sdk";

// ── Settings (capability `settings`) ────────────────────────────────────────

export function getSetting(key: string): any {
  const result = hostCall("peckboard_get_plugin_setting", { key });
  return result?.value ?? null;
}

// ── Plugin document store (capability `store`) ──────────────────────────────

export function storePut(collection: string, key: string, data: unknown): void {
  hostCall("peckboard_store_put", { collection, key, data });
}

export function storeGet(collection: string, key: string): any {
  const result = hostCall("peckboard_store_get", { collection, key });
  return result?.value ?? null;
}

// ── Programs (capability `exec`, programs `python3` / `python`) ─────────────

export interface ExecResult {
  exit_code: number | null;
  stdout: string;
  stderr: string;
  stdout_truncated: boolean;
  stderr_truncated: boolean;
  timed_out: boolean;
}

/// Run a granted program in the caller's folder. `command` must be a bare
/// executable name the grant lists — args are an argv array, never a shell
/// string, so there is no shell to interpret metacharacters. cwd is pinned by
/// core to the caller's folder root; anything repo-scoped is addressed by a
/// relative path argument the driver re-validates. The program runs in the
/// plugin exec profile: cleared environment, `HOME` = a private temp
/// directory, no network (this plugin does not request `exec-network`), reads
/// limited to system locations, the folder and the granted `~/.local/lib`.
/// Output is capped at 1 MiB per stream and the child is killed past
/// `timeout_secs` (core clamps to 600).
export function exec(
  command: string,
  args: string[],
  timeoutSecs?: number,
): ExecResult {
  const input: Record<string, unknown> = { command, args };
  if (typeof timeoutSecs === "number") {
    input.timeout_secs = timeoutSecs;
  }
  return hostCall("peckboard_exec", input) as ExecResult;
}

// ── Project files (capability `files-read`) ─────────────────────────────────

/// Read one UTF-8 text file under the caller's folder. Throws if it is missing
/// or escapes the folder jail.
export function readFile(path: string): string {
  const result = hostCall("peckboard_read_file", { path });
  return typeof result?.content === "string" ? result.content : "";
}

// ── Scope (always allowed) ───────────────────────────────────────────────────

/// The folder/project/session this call is running in, as core resolved it:
/// the verified MCP invocation scope, or the scope of the authenticated page
/// request (with `user-authority`). `{folder_id: null}` when the plugin is in
/// neither (a public request) — which the switches read as "disabled".
export function callerScope(): {
  folder_id: string | null;
  project_id: string | null;
  session_id: string | null;
  authority: boolean;
} {
  return hostCall("peckboard_caller_scope", {});
}

// ── Sessions (capability `sessions-write`) ───────────────────────────────────

/// Set (or, with `null`, clear) the session's standing system prompt. Core
/// appends it AFTER the standing Peckboard prompt, and it takes effect on the
/// session's next agent run — core reads `session.system_prompt` at every
/// dispatch.
export function setSessionSystemPrompt(
  sessionId: string,
  prompt: string | null,
): void {
  const input: Record<string, unknown> = { session_id: sessionId };
  if (prompt !== null) {
    input.system_prompt = prompt;
  }
  hostCall("peckboard_set_session_system_prompt", input);
}
