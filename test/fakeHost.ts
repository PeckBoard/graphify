// A stand-in for the Peckboard host, shared by the tests that drive real
// plugin code paths. It installs fake host functions through the SDK's
// `setHostFunctionsForTesting`; each test then declares only the host
// functions it cares about (`peckboard_<name>`), and every other function the
// plugin imports answers `{}`.
//
// A handler may throw a string to simulate a failed call — `denied: …` is
// what the capability guard says when the operator's grant is narrower than
// the manifest.

import { setHostFunctionsForTesting } from "peckboard-plugin-sdk";

/// Every host function this plugin's capabilities import and the code calls.
export const HOST_FUNCTIONS = [
  "get_plugin_setting",
  "store_put",
  "store_get",
  "exec",
  "read_file",
  "caller_scope",
  "set_session_system_prompt",
] as const;

/// Every host call the code under test made, in order (`peckboard_<name>`).
export const hostCalls: { name: string; input: any }[] = [];

let handlers: Record<string, (input: any) => unknown> = {};

function install(): void {
  const table: Record<string, (input: string) => string> = {};
  for (const fn of HOST_FUNCTIONS) {
    const name = `peckboard_${fn}`;
    table[fn] = (raw: string) => {
      const input = JSON.parse(raw || "{}");
      hostCalls.push({ name, input });
      const h = handlers[name];
      return JSON.stringify(h ? h(input) : {});
    };
  }
  setHostFunctionsForTesting(table);
}

/// Replace the declared host functions and clear the call log.
export function setHandlers(
  next: Record<string, (input: any) => unknown>,
): void {
  handlers = next;
  hostCalls.length = 0;
  install();
}

/// Host functions for the plugin document store, backed by a plain object.
/// Keys are `<collection>/<key>`, which is also how the assertions read.
export function docStore(seed: Record<string, unknown> = {}): {
  docs: Record<string, unknown>;
  handlers: Record<string, (input: any) => unknown>;
} {
  const docs: Record<string, unknown> = { ...seed };
  return {
    docs,
    handlers: {
      peckboard_store_get: ({ collection, key }: any) => ({
        value: docs[`${collection}/${key}`] ?? null,
      }),
      peckboard_store_put: ({ collection, key, data }: any) => {
        docs[`${collection}/${key}`] = data;
        return {};
      },
    },
  };
}

/// One `peckboard_exec` result: the driver's payload as its last stdout line.
export function driverStdout(payload: unknown) {
  return {
    exit_code: 0,
    stdout: `import noise\n${JSON.stringify(payload)}\n`,
    stderr: "",
    stdout_truncated: false,
    stderr_truncated: false,
    timed_out: false,
  };
}
