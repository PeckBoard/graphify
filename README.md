# Peckboard Graphify plugin

A Peckboard WASM plugin that turns each repo in a folder into a **queryable
knowledge graph**, hands that graph to the agent as MCP tools, and ships a
per-repo visualizer.

- **Deterministic builds** — [graphify](https://pypi.org/project/graphifyy/)'s
  tree-sitter AST pass plus its cross-file call-graph second pass. No LLM, no
  network, no tokens spent.
- **MCP tools** — the agent builds a graph, walks the shortest path between two
  concepts, and explains one concept with its neighbours, community, and
  centrality.
- **A session system prompt** — every session in the folder is told the graph
  exists, how big it is, and when querying it beats opening files.
- **Off until you say otherwise** — a folder carries a Graphify switch, and
  each repo inside it carries its own. Both start off.
- **Visualizer** — a sidebar page ("Graphify") that lists every repo in the
  folder, carries those switches, shows its headline numbers, and draws the
  graph.

graphify runs as a **Python library**, not a service: the plugin ships a driver
program it executes through the `peckboard_exec` host function, so nothing is
installed globally and no daemon is left running.

## MCP tools

| Tool               | What it does                                                                                                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `graphify_build`   | Build or refresh the graph → `graphify-out/graph.json` + `GRAPH_REPORT.md`. Returns node/edge/community counts, the god nodes, and the confidence split. `update` (default `true`) reuses graphify's per-file SHA256 cache; `false` forces a full re-extract. |
| `graphify_path`    | Shortest path between two concepts, hop by hop, with the relation and confidence on each edge, **plus a diagram of the chain the chat renders inline**. `source`/`target` match loosely against node labels and source files, so partial names work.          |
| `graphify_explain` | One concept: where it is defined, every direct neighbour with relation + confidence, the community it belongs to with its other members, and its degree rank.                                                                                                 |

Every tool takes an optional `repo` — a path **relative to the folder root**
(`.` = the folder itself), because core pins command execution to that root.
`graphify_path` and `graphify_explain` need a graph; both answer with an
explicit "call `graphify_build` first" when there isn't one.

Edges carry a confidence: **EXTRACTED** (stated in the source), **INFERRED**
(deduced by the cross-file pass), **AMBIGUOUS** (uncertain).

## Switching it on

Nothing runs until it is switched on, at two levels:

| Switch                      | Where                                             | Default |
| --------------------------- | ------------------------------------------------- | ------- |
| **Graphify in this folder** | top bar of the Graphify page, or `graphify_build` | off     |
| One repo inside that folder | the repo's card, or `graphify_build`              | off     |

Installing the plugin therefore runs nothing on its own. A session turns it on
by calling `graphify_build`: the build flips both switches for the caller's
folder and that repo first (the result carries `switched_on: true` when it
did), then builds. Only a call with no resolvable folder still refuses.

While a folder or repo is off:

- `graphify_path` and `graphify_explain` answer `{enabled: false, error,
next_step}`, and the next step is "call `graphify_build`". `mcp_tools` is
  manifest-level, so a tool cannot be _hidden_ per folder — refusing is the
  honest equivalent, and the refusal is a normal tool result the agent can act
  on;
- the session system prompt is not written (and an existing one is taken back
  off) — core's shared provider prompt already tells every agent how to use the
  tools and that `graphify_build` switches graphify on;
- the page still **lists** repos, because that is how you choose one to enable,
  but it will not draw them until they are on.

Turning a folder or repo off on the page stops the query tools until the next
`graphify_build` from a session in that folder.

Both live in the plugin document store, keyed by folder (`folders/<folder id>`)
and by folder-and-repo (`repos/<folder id>|<repo path>`). The folder id is part
of the key because core scopes that store by _plugin_, not by folder — which is
also why the old build records, keyed on the bare repo path, collided between
two folders that each had a `.` repo.

## The path diagram

A found `graphify_path` also comes back as a PNG: the hop chain drawn as a lit
polyline zig-zagging across a dim constellation, each node named and each
segment labelled with its relation and confidence. The tool result carries it as
`_image_base64`, which core (`peckboard/src/routes/mcp.rs`) turns into an MCP
image content block: the chat shows it in the tool card and a vision model sees
the route rather than parsing JSON. Turn it off with the **Draw the path in
chat** setting when the vision tokens aren't worth it.

The renderer (`src/pathimage.ts`, inlined into the driver) is standard-library
Python — `zlib` for the PNG stream, and antialiased lines, radial glows and a
5x7 bitmap font written by hand on a byte buffer. That is deliberate: the venv
is graphify's, and matplotlib only lands in it as a graspologic dependency. Two
things the layout does that are worth knowing before editing it:

- **Rows are serpentine, bands follow the column.** Five nodes a row, running
  left-to-right then right-to-left, and because `PER_ROW` is odd every row both
  starts and ends on the lower band — so a row change is a clean vertical drop
  rather than a diagonal across the labels.
- **Labels are placed, not just drawn.** Every node label reserves a box; each
  edge label then takes the first offset along its segment's perpendicular that
  lands clear of what is already there. Without it the row-seam labels stack.

The background field is decorative — a seeded LCG lays it out, not real
neighbours — so the picture is deterministic per query without pretending to
show graph structure it hasn't got. A render failure is swallowed, so a diagram
bug can never cost the caller the answer, and paths longer than 14 nodes are
drawn to that cap with the remainder stated in the footer.

## What the graph does _not_ contain

`graphify_build` is graphify's **code-only** pass: source files parsed by
tree-sitter (`.py .ts .js .go .rs .java .cpp .c .rb .swift .kt .cs .scala .php
.cc .cxx .hpp .h .kts`). It does not read docs, PDFs, or images. For a
multimodal graph, run graphify's own `/graphify` skill — the session prompt says
so, so the agent doesn't ask this graph for prose it never ingested.

## Visualizer

The manifest contributes the same **Graphify** page three ways — a project menu
entry, a session menu entry, and a button on each row of the **Folders** page —
served at `/plugin-api/v1/graphify` and framed in a sandboxed iframe. Never a
global sidebar entry: a global page carries no scope header, so core resolves no
folder for it and every route below refuses. All three surfaces read the same
state — the switches are keyed by folder id — so a folder enabled from a project
reads back enabled on the Folders page. It reads its data from the
authenticated `/api/plugin-ui/graphify/*` routes through the standard
parent-proxied fetch bridge:

| Route               | Returns                                                                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET …/status`      | `{graphify_installed, python_bin, version, folder_known, folder_enabled}`                                                                       |
| `GET …/repos`       | Every graph target in the folder with its switch, counts, confidence split, god nodes, and build time — plus `folder_known` / `folder_enabled`. |
| `GET …/graph?repo=` | Nodes (with degree), edges, communities, and whole-graph `stats`; a refusal when that repo is switched off.                                     |
| `POST …/build`      | Same summary `graphify_build` returns — routed through the tool, so page and agent obey one gate.                                               |
| `POST …/enable`     | `{scope: "folder" \| "repo", repo?, enabled}` → the flipped state plus a fresh repo list.                                                       |
| `POST …/install`    | `{installed, timed_out, output, manual_command}`.                                                                                               |

`/graph` returns the highest-degree slice of a large graph and flags it with
`truncated`; `stats` always describes the **whole** graph, so a capped drawing
never misreports its size.

## Installing graphify

**graphify installs nothing itself.** Peckboard plugins are fully isolated from
each other, so graphify cannot invoke the App Manager (or any other plugin).
The agent can: the handoff tells it to ask the user with `ask_user`, then call
the App Manager's own `app_install` tool for `python3`, `pip`, `graphifyy` on
target `local`, follow `app_status`, and retry. A person can use the page link
instead.

When a tool runs and graphify's Python package is missing, the tool answers
with a structured handoff instead of installing anything:

```json
{
  "installed": false,
  "error": "graphify is not installed for python3",
  "next_step": "ask the user (ask_user) to approve installing graphify through the Peckboard App Manager. On approval, call app_install for 'python3', 'pip', 'graphifyy', in that order, with target='local' … poll app_status … then retry this call. A person can do the same on the App Manager page (/plugin-page/app-manager/app-manager?install=python3,pip,graphifyy&from=graphify). …",
  "app_manager": {
    "page": "/plugin-page/app-manager/app-manager?install=python3,pip,graphifyy&from=graphify",
    "install": ["python3", "pip", "graphifyy"],
    "target": "local",
    "note": "graphify cannot invoke the App Manager (plugins are isolated) and installs nothing itself — …"
  },
  "manual_command": "python3 -m venv .graphify-venv && .graphify-venv/bin/python -m pip install graphifyy"
}
```

- **Agent path (recommended):** the agent asks the user, then calls
  `app_install` / `app_status` as above — the shared provider prompt in core
  tells every provider's sessions to do exactly this.
- **App Manager page:** every "graphify isn't installed" banner
  on the Graphify page — including the **install failed** and **timed out**
  ones — carries an **Install from App Manager** button. Clicking it asks the
  host to open the App Manager page with the request prefilled
  (`?install=python3,pip,graphifyy&from=graphify`, read by App Manager 0.6.0
  and later), so those three land in a request bar with an Install button
  each. The App Manager tracks `graphifyy` in its own **pip namespace**
  (versions via `pip list --format=freeze`, dependency edges via `pip show`),
  clearly labelled apart from system packages. The link only prefills the
  form — a person still clicks Install there; graphify cannot do it for them.

  The button posts `plugin-ui-open-page` to the host rather than opening a
  tab, and so needs **Peckboard >= 0.0.168**. A `target=_blank` tab cannot
  work: plugin pages are framed in an iframe sandboxed without
  `allow-same-origin`, a popup inherits that sandbox, and the opaque origin it
  lands in makes the app's own asset requests carry `Origin: null` — which
  core's CSRF origin check answers with 403, so the tab renders blank.

- **Manual fallback** (no App Manager installed):

  ```bash
  python3 -m venv .graphify-venv && .graphify-venv/bin/python -m pip install graphifyy
  ```

- **Legacy self-install:** the `auto_install` setting (**off by default**)
  restores the old behaviour: before the first build the plugin tries to
  create a private venv `.graphify-venv/` at the folder root and pip-install
  `graphifyy` into it. The Graphify page's **Install graphify** button runs
  this same self-install on an explicit click, whatever the setting says.
  **pip needs the network, and since 1.0.0 the plugin's programs run without
  it**: the plugin does not request `exec-network` (consent ticks every
  requested capability by default, and graph builds should stay offline). The
  driver checks for network access first; without it nothing is created and
  the answer says to install through the App Manager or run the manual
  command. Only an operator who runs the plugin unsandboxed gets a working
  self-install; a cold install can then still outrun the 600-second command
  ceiling, in which case the result carries the manual command.

The driver looks for graphify in three places: the configured interpreter's
own site directories, the folder-root `.graphify-venv/`, and the real user's
site (`~/.local/lib/pythonX.Y/site-packages`), which is where the App
Manager's `pip install --user` puts it. Inside the plugin exec sandbox `HOME`
is a private temp directory, so the driver finds the real home from the
password database, and the manifest's path grant (`~/.local/lib`, read) is
what lets the sandboxed interpreter read it. An operator who drops that grant
leaves only the folder-root venv.

`python_bin` must name a program the plugin is granted — `python3` or
`python`.

## Security

- The `repo` argument is **plugin-supplied**, so it is jailed twice: once in
  TypeScript before the driver is invoked, and once in the driver against the
  real filesystem. Relative segments only; an absolute path or a `..` that
  climbs above the folder root is refused either way.
- Commands run through the `exec` host function: a bare program name the
  grant lists, an **argv array** (never a shell string, so there is nothing to
  interpret metacharacters), cwd pinned to the folder root, output capped at
  1 MiB per stream, and the child killed past the timeout. Peckboard runs it
  in the plugin exec profile: cleared environment, private temp `HOME`, no
  network, reads limited to system locations, the folder and `~/.local/lib`,
  writes limited to the folder and the temp directory.
- Building and querying a graph are local and offline; installing graphify
  is the only step that would need the network, and the plugin does not get
  it (see above).
- The plugin writes into the folder it is pointed at (`graphify-out/`) and reads
  nothing outside it except the user's Python site packages.

## Settings

| Key                  | Type    | Default             | Description                                                                                                                                                                                                      |
| -------------------- | ------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `python_bin`         | select  | `python3`           | Interpreter that runs the driver. Must be a granted program.                                                                                                                                                     |
| `auto_install`       | boolean | `false`             | Off: a missing graphify becomes an App Manager handoff — nothing installs itself. On (legacy): try to self-install into `.graphify-venv/` at the folder root (needs network the sandboxed plugin does not have). |
| `prompt_mode`        | select  | `when_graph_exists` | Whether to tell the agent about the graph: `when_graph_exists`, `always`, or `off`.                                                                                                                              |
| `path_image`         | boolean | `true`              | Return a found `graphify_path` as a diagram the chat renders inline.                                                                                                                                             |
| `build_timeout_secs` | number  | `600`               | How long one build may run before it is killed (30 to 600).                                                                                                                                                      |

## How it works

`src/driver.ts` holds one Python program, run as
`python3 -c "<driver>" <subcommand> [args]`. Its subcommands are `probe`,
`repos`, `build`, `summary`, `graph`, `path`, and `explain`; the last line of
stdout that parses as a JSON object is the result, so a chatty dependency can't
confuse the reader, and every failure path emits `{"error": …}` rather than
letting a traceback be the only output.

graphify ships **no build CLI** — its `__main__` only offers install / benchmark
/ hook — so the driver reimplements `graphify.watch._rebuild_code`: extract →
build → cluster → analyze → report → export. Reimplementing rather than calling
it buys three things: a build can target a subdirectory, a full rebuild can drop
the extraction cache, and files are filtered on their path _relative to the repo_
(graphify's own filter drops any file whose absolute path contains a dotted
part, which silently empties a repo checked out under `.peckboard/worktrees/`).

Aggregate counts are computed in Python, because a large graph does not fit
through the 1 MiB stdout cap. `src/graph.ts` owns everything that can be done on
the TypeScript side, and is pure so it can be unit-tested without a host.

## Build

A WebAssembly component for the Peckboard plugin SDK (`peckboard:plugin`
world, QuickJS backend). The static `manifest.json` holds the capabilities,
settings, tools, routes and UI items.

```bash
npm ci            # also bundles the page (prepare) into src/generated/
npm test
npm run build     # → dist/graphify.wasm (needs PECK_PLUGIN or peck-plugin on PATH)
```

`scripts/bundle-page.mjs` bundles `page/` into one string constant the served
HTML inlines: Peckboard's plugin-page CSP allows same-origin loads only, so the
page carries every script and style inline.

## Install

Install from the registry or the Plugins screen, then accept the consent
prompt. It requests `exec` (programs `python3`, `python`), `files-read`,
`paths` (`~/.local/lib`, read), `sessions-read`, `sessions-write`,
`settings`, `store` and `user-authority`; no network, no `exec-network`.
